#include "../bridge/Equalizer.h"
#include <stdio.h>
#include <assert.h>
static float samples[96000],copy[96000];
static void wave(float level){
    for(int i=0;i<48000;++i){samples[i*2]=samples[i*2+1]=level*sinf(6.283185307f*i/48);}
}
static double rms(void){
    double sum=0;
    for(int i=48000;i<96000;i+=2){
        assert(isfinite(samples[i]) && samples[i]==samples[i+1]);
        assert(fabs(samples[i])<=1);
        sum+=samples[i]*samples[i];
    }
    return sqrt(sum/24000);
}
int main(void){
    int gains[10]={0};
    PTProcessor p={0};
    wave(.5);memcpy(copy,samples,sizeof(copy));
    assert(PTConfigure(&p,48000,gains,0));
    PTProcess(&p,samples,48000);
    assert(!memcmp(samples,copy,sizeof(copy)));
    gains[5]=-12;
    assert(PTConfigure(&p,48000,gains,0));PTProcess(&p,samples,48000);
    assert(rms()>.086 && rms()<.093);
    gains[5]=0;
    wave(.95);assert(PTConfigure(&p,48000,gains,1));PTProcess(&p,samples,48000);
    assert(rms()>.09 && rms()<.18);
    wave(.01);assert(PTConfigure(&p,48000,gains,1));PTProcess(&p,samples,48000);
    assert(fabs(rms()-.007071)<.0001);
    for(int i=0;i<10;++i)gains[i]=12;
    wave(3);assert(PTConfigure(&p,48000,gains,1));PTProcess(&p,samples,48000);rms();
    puts("PASS bypass, 1 kHz response, stereo attenuation, quiet passage, peak protection");
}
