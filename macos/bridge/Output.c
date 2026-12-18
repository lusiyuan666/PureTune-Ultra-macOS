#include <AudioToolbox/AudioToolbox.h>
#include <CoreAudio/CoreAudio.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "bass.h"
#include "Equalizer.h"

// Core Audio owns the hardware. BASS runs exclusively on the no-sound device.
// This avoids a device listener trying to reopen an endpoint when hog mode changes.
typedef struct {
    AudioUnit unit;
    DWORD mixer;
    PTProcessor tone;
    _Atomic(float) level;
    _Atomic(float) history[512];
    _Atomic(unsigned) cursor;
} Output;

static OSStatus render(void *context, AudioUnitRenderActionFlags *flags,
    const AudioTimeStamp *time, UInt32 bus, UInt32 frames, AudioBufferList *data) {
    Output *out = context;
    if (data->mNumberBuffers != 1 || !data->mBuffers[0].mData) return kAudio_ParamError;
    AudioBuffer *buffer = data->mBuffers;
    UInt32 wanted = frames * 2 * sizeof(float);
    if (buffer->mDataByteSize < wanted) return kAudio_ParamError;
    float *pcm = buffer->mData;
    DWORD n = BASS_ChannelGetData(out->mixer, pcm, wanted);
    if (n > wanted) n = 0; // BASS error sentinel
    if (n < wanted) memset((char *)pcm + n, 0, wanted - n);
    PTProcess(&out->tone,pcm,frames);
    buffer->mDataByteSize = wanted;
    float max = 0;
    for (size_t i = 0; i < n / sizeof(float); i++) {
        float x = fabsf(pcm[i]);
        if (x > max) max = x;
    }
    atomic_store_explicit(&out->level, max, memory_order_relaxed);
    // Only copy the newest samples on the real-time thread, never allocate
    // memory, lock, or run the spectrum calculation here.
    unsigned cursor=atomic_load_explicit(&out->cursor,memory_order_relaxed);
    for (UInt32 i=frames>512?frames-512:0;i<frames;i++)
        atomic_store_explicit(&out->history[cursor++ & 511],(pcm[i*2]+pcm[i*2+1])*.5f,memory_order_relaxed);
    atomic_store_explicit(&out->cursor,cursor,memory_order_release);
    return noErr;
}

// Enumeration runs on a worker, never on the render callback. Numeric
// AudioObjectIDs can be reused. Persist only a digest of the hardware UID.
int PTDevices(AudioDeviceID *devices, UInt32 capacity) {
    AudioObjectPropertyAddress key = {kAudioHardwarePropertyDevices,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    UInt32 bytes = 0;
    if (AudioObjectGetPropertyDataSize(kAudioObjectSystemObject,&key,0,NULL,&bytes)) return -1;
    if (!devices || bytes > capacity*sizeof(*devices)) return (int)(bytes/sizeof(*devices));
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject,&key,0,NULL,&bytes,devices)) return -1;
    return (int)(bytes/sizeof(*devices));
}
static int textProperty(AudioDeviceID device, AudioObjectPropertySelector selector, char *out, UInt32 cap) {
    AudioObjectPropertyAddress key = {selector,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    CFStringRef value = NULL;
    UInt32 bytes = sizeof(value);
    if (AudioObjectGetPropertyData(device,&key,0,NULL,&bytes,&value) || !value) return 0;
    int ok=CFStringGetCString(value,out,cap,kCFStringEncodingUTF8);
    CFRelease(value);
    return ok && out[0];
}
int PTDeviceInfo(AudioDeviceID device,char *uid,char *name,UInt32 capacity) {
    AudioObjectPropertyAddress key = {kAudioDevicePropertyStreams,kAudioDevicePropertyScopeOutput,kAudioObjectPropertyElementMain};
    UInt32 bytes=0;
    if (AudioObjectGetPropertyDataSize(device,&key,0,NULL,&bytes) || !bytes) return 0;
    return textProperty(device,kAudioDevicePropertyDeviceUID,uid,capacity) &&
        textProperty(device,kAudioObjectPropertyName,name,capacity);
}

int PTOutputRate(AudioDeviceID device) {
    AudioObjectPropertyAddress address = {kAudioDevicePropertyNominalSampleRate,
        kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
    Float64 hz = 0;
    UInt32 len = sizeof(hz);
    if (AudioObjectGetPropertyData(device,&address,0,NULL,&len,&hz) || hz < 8000 || hz > 768000) return 0;
    return (int)lround(hz);
}

// Hann window and logarithmically spaced Goertzel bands, sampled by the UI timer.
void PTBands(Output *out,float *bands) {
    unsigned cursor=atomic_load_explicit(&out->cursor,memory_order_acquire);
    float frame[512];
    for (unsigned i=0;i<512;i++) {
        float x=atomic_load_explicit(&out->history[(cursor+i)&511],memory_order_relaxed);
        frame[i]=x*(.5f-.5f*cosf(6.2831853f*i/511));
    }
    for(unsigned b=0;b<24;b++) {
        float coeff=2*cosf(6.2831853f*powf(161.0f,b/23.0f)/512.0f);
        float prev=0, last=0;
        for (int j=0;j<512;j++){
            float y=frame[j]+coeff*prev-last;
            last=prev;prev=y;
        }
        float magnitude=sqrtf(fmaxf(0,prev*prev+last*last-coeff*prev*last))/128.0f;
        bands[b+2]=fminf(1.0f,log1pf(42*magnitude)/3.2f);
    }
}

float PTOutputLevel(Output *out) {
    return atomic_load_explicit(&out->level, memory_order_relaxed);
}

void PTOutputClose(Output *out) {
    if (!out) return;
    if (out->unit) {
        AudioOutputUnitStop(out->unit);
        AudioUnitUninitialize(out->unit);
        AudioComponentInstanceDispose(out->unit);
    }
    free(out);
}

Output *PTOutputOpen(AudioDeviceID id, int rate, DWORD mixer, OSStatus *status) {
    const AudioComponentDescription desc = {kAudioUnitType_Output,kAudioUnitSubType_HALOutput,
        kAudioUnitManufacturer_Apple,0,0};
    AudioComponent component = AudioComponentFindNext(NULL,&desc);
    Output *out = calloc(1,sizeof(Output));
    if (!component || !out) { free(out); *status = -1; return NULL; }
    out->mixer = mixer;
    atomic_init(&out->tone.state,0);
    atomic_init(&out->level, 0);
    atomic_init(&out->cursor,0);
    for (int i=0;i<512;i++) atomic_init(&out->history[i],0);
    AudioStreamBasicDescription format = {
        .mSampleRate = rate, .mFormatID = kAudioFormatLinearPCM,
        .mFormatFlags = kAudioFormatFlagsNativeFloatPacked, .mBytesPerPacket = 8,
        .mFramesPerPacket = 1, .mBytesPerFrame = 8, .mChannelsPerFrame = 2, .mBitsPerChannel = 32 };
    AURenderCallbackStruct cb = {render,out};
    if ((*status = AudioComponentInstanceNew(component,&out->unit)) ||
        (*status = AudioUnitSetProperty(out->unit,kAudioOutputUnitProperty_CurrentDevice,
            kAudioUnitScope_Global,0,&id,sizeof(id))) ||
        (*status = AudioUnitSetProperty(out->unit,kAudioUnitProperty_StreamFormat,
            kAudioUnitScope_Input,0,&format,sizeof(format))) ||
        (*status = AudioUnitSetProperty(out->unit,kAudioUnitProperty_SetRenderCallback,
            kAudioUnitScope_Input,0,&cb,sizeof(cb))) ||
        (*status = AudioUnitInitialize(out->unit))) {
        PTOutputClose(out);
        return NULL;
    }
    return out;
}

OSStatus PTOutputStart(Output *out) { return AudioOutputUnitStart(out->unit); }
OSStatus PTOutputStop(Output *out) { return AudioOutputUnitStop(out->unit); }

// Device configuration runs on the playback worker, never in render().
int PTTransport(AudioDeviceID id) {
    AudioObjectPropertyAddress key = { kAudioDevicePropertyTransportType,
        kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain };
    UInt32 value = 0, size = sizeof(value);
    if (AudioObjectGetPropertyData(id,&key,0,NULL,&size,&value)) return 0;
    switch (value) {
        case kAudioDeviceTransportTypeBuiltIn: return 1;
        case kAudioDeviceTransportTypeUSB: return 2;
        case kAudioDeviceTransportTypeThunderbolt: return 3;
        case kAudioDeviceTransportTypeBluetooth:
        case kAudioDeviceTransportTypeBluetoothLE: return 4;
        case kAudioDeviceTransportTypeAirPlay: return 5;
        case kAudioDeviceTransportTypeVirtual: return 6;
        case kAudioDeviceTransportTypeHDMI: return 7;
        default: return 0;
    }
}
int PTCanSetRate(AudioDeviceID id,int rate) {
    int kind = PTTransport(id);
    if (kind<1 || kind>3 || rate<8000 || rate>768000) return 0;
    AudioObjectPropertyAddress prop={kAudioDevicePropertyNominalSampleRate,
        kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    Boolean writable = false;
    if(AudioObjectIsPropertySettable(id,&prop,&writable) || !writable) return 0;
    prop.mSelector=kAudioDevicePropertyAvailableNominalSampleRates;
    AudioValueRange range[128];
    UInt32 size=sizeof(range);
    if(AudioObjectGetPropertyData(id,&prop,0,NULL,&size,range) || size>sizeof(range))return 0;
    for(unsigned i=0;i<size/sizeof(AudioValueRange);i++){
        if(range[i].mMinimum<=rate && rate<=range[i].mMaximum)return 1;
    }
    return 0;
}
int PTRequestRate(AudioDeviceID id,int rate) {
    if (!PTCanSetRate(id,rate)) return 0;
    AudioObjectPropertyAddress prop={kAudioDevicePropertyNominalSampleRate,
        kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    Float64 hz=rate;
    return !AudioObjectSetPropertyData(id,&prop,0,NULL,sizeof(hz),&hz);
}

int PTSetTone(Output *out, int rate, const int gains[10], int level) {
    return out && gains && rate>0 ? PTConfigure(&out->tone,rate,gains,level):0;
}
