// Independent HAL readback: do not infer ownership from the player's UI.
#include <CoreAudio/CoreAudio.h>
#include <stdio.h>
#include <stdlib.h>
int main(int argc,char** argv) {
    AudioObjectPropertyAddress p={kAudioHardwarePropertyDefaultOutputDevice,kAudioObjectPropertyScopeGlobal,kAudioObjectPropertyElementMain};
    AudioObjectID id=0;
    UInt32 len=sizeof(id), active=0;
    if (AudioObjectGetPropertyData(kAudioObjectSystemObject,&p,0,NULL,&len,&id))return 1;
    unsigned initial=id;
    if(argc==2)id=atoi(argv[1]);
    p.mSelector=kAudioDevicePropertyDeviceIsRunningSomewhere;
    AudioObjectGetPropertyData(id,&p,0,NULL,&len,&active);
    p.mSelector=kAudioDevicePropertyHogMode;
    pid_t owner=-2;
    if (AudioObjectGetPropertyData(id,&p,0,NULL,&len,&owner))return 2;
    printf("%d %d %u %u\n",owner,active,id,initial);
    return 0;
}
