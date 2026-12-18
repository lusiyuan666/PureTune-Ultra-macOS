#pragma once
#include <math.h>
#include <stdint.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <string.h>

typedef struct { double b0,b1,b2,a1,a2; } PTBand;
typedef struct {
    PTBand bands[10];
    unsigned count,rate;
    bool level;
    double headroom;
} PTTone;
typedef struct {
    PTTone tone, next;
    atomic_uint state;
    double history[2][10][2];
    double envelope, attenuation;
} PTProcessor;

// Coefficients are constructed off the render thread. 0 = no message,
// 1 = control thread writing, 2 = ready, 3 = renderer copying.
static int PTConfigure(PTProcessor *p,unsigned rate,const int *gains,int level) {
    static const int frequencies[]={31,62,125,250,500,1000,2000,4000,8000,16000};
    PTTone config={.rate=rate,.level=!!level,.headroom=1};
    for(int i=0;i<10;++i) {
        if(!gains[i] || frequencies[i]>=rate*.48) continue;
        const double db=fmin(12,fmax(-12,gains[i]));
        const double omega=6.283185307179586*frequencies[i]/rate;
        const double amp=pow(10.0,db/40),alpha=sin(omega)/(2*1.41421356), norm=1/(1+alpha/amp);
        config.bands[config.count++]=(PTBand){
            (1+alpha*amp)*norm,-2*cos(omega)*norm,(1-alpha*amp)*norm,
            -2*cos(omega)*norm,(1-alpha/amp)*norm
        };
        // Leave space for positive boosts. The final knee catches peaks
        // from overlapping bands or a particularly hot source.
        config.headroom=fmin(config.headroom,pow(10.0,-db/20));
    }
    unsigned state=atomic_load(&p->state);
    if ((state!=0 && state!=2) || !atomic_compare_exchange_strong(&p->state,&state,1)) return 0;
    p->next=config;
    atomic_store(&p->state,2);
    return 1;
}
static void PTProcess(PTProcessor *p,float *pcm,unsigned frames) {
    unsigned ready=2;
    if(atomic_compare_exchange_strong(&p->state,&ready,3)){
        p->tone=p->next;
        atomic_store(&p->state,0);
        memset(p->history,0,sizeof(p->history));
        p->envelope=0;
        p->attenuation=1;
    }
    const PTTone *tone=&p->tone;
    if(!tone->count && !tone->level)return;
    // Linked stereo attenuation only. Quiet passages are never amplified.
    const double attack=1./(.04*tone->rate), release=1./(1.8*tone->rate);
    for(unsigned i=0;i<frames;i++){
        if(tone->level) {
            double l=pcm[2*i],r=pcm[2*i+1],energy=(l*l+r*r)*.5;
            p->envelope+=(energy-p->envelope)*(energy>p->envelope ? attack:release);
            double goal=p->envelope>.0225 ? .15/sqrt(p->envelope):1;
            p->attenuation+=(goal-p->attenuation)*(goal<p->attenuation?attack:release);
        }
        for(int ch=0;ch<2;ch++) {
            double v=pcm[2*i+ch]*tone->headroom*p->attenuation;
            for(unsigned j=0;j<tone->count;j++){
                const PTBand *f=&tone->bands[j];
                double *mem=p->history[ch][j];
                double out=f->b0*v+mem[0];
                mem[0]=f->b1*v-f->a1*out+mem[1];
                mem[1]=f->b2*v-f->a2*out;
                v=out;
            }
            if(fabs(v)>.9)v=copysign(.9+.099*tanh((fabs(v)-.9)/.099),v);
            pcm[2*i+ch]=(float)v;
        }
    }
}
