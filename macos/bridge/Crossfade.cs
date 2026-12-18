using CloudLitePlayer.Models;
using ManagedBass;
using ManagedBass.Mix;

namespace CloudLitePlayer.Services;

public sealed partial class BassGaplessEngine
{
    int tail;

    // Only the currently selected song and one outgoing tail can be connected.
    // Both envelopes follow the mixer's audio clock, even after a pause.
    internal void TryCrossfade(TrackItem selected, int seconds)
    {
        TrackItem next;
        long generation, transition;
        int played;
        lock (_lock)
        {
            if (_disposed || tail != 0 || !_playWhenReady || !_isPlaying || _currentHandle == 0
                || _nextHandle == 0 || _nextTrack is not {} candidate || _nextIsValid?.Invoke()==false
                || !SameTrack(_currentTrack,selected) || SameTrack(selected,candidate)
                || _currentDurationSec <= 18 || _nextDurationSec <= seconds + 1
                || (MatchRate && _output.IsExclusive && _nextNative && _nextRate != _mixerRate)) return;
            if (selected.Source==candidate.Source &&
                ((selected.AlbumId>0 && selected.AlbumId==candidate.AlbumId) ||
                (!string.IsNullOrEmpty(selected.ExternalAlbumId) && selected.ExternalAlbumId==candidate.ExternalAlbumId))) return;
            if (!string.IsNullOrWhiteSpace(selected.Album) && selected.Album!="未知专辑" &&
                string.Equals(selected.Album.Trim(),candidate.Album?.Trim(),StringComparison.OrdinalIgnoreCase)) return;

            double remaining=_currentDurationSec-Position.TotalSeconds;
            if (remaining>seconds || remaining<.35) return;
            long end=Bass.ChannelSeconds2Bytes(_mixer,remaining);
            if (end<=0) return;
            var flags=BassFlags.MixerChanNoRampin | BassFlags.MixerChanPause;
            if (!BassMix.MixerAddChannel(_mixer,_nextHandle,flags)) return;
            bool Ramp(int handle,float from,float to) => BassMix.ChannelSetEnvelope(handle,
                MixEnvelope.Volume,[new(){Position=0,Value=from},new(){Position=end,Value=to}],2);
            if (!Ramp(_nextHandle,0,1) || !Ramp(_currentHandle,1,0))
            {
                BassMix.MixerRemoveChannel(_nextHandle);
                return;
            }
            tail=_currentHandle;
            played=(int)(_currentDurationSec-remaining);
            generation=_currentGeneration;
            transition=++_transition;
            next=candidate;
            _currentHandle=_nextHandle;
            _sourceRate=_nextRate;
            _currentTrack=next;
            _currentDurationSec=_nextDurationSec;
            _currentIsLocalFile=_nextIsLocalFile;
            _nextHandle=0; _nextTrack=null; _nextDurationSec=0;
            _nextUrl=null; _nextIsValid=null; _nextIsLocalFile=false;
            BassMix.ChannelSetSync(_currentHandle,SyncFlags.End | SyncFlags.Mixtime,0,_mixtimeEndProc,IntPtr.Zero);
            BassMix.ChannelFlags(_currentHandle,BassFlags.AutoFree,BassFlags.MixerChanPause | BassFlags.AutoFree);
        }
        TrackFinished?.Invoke(selected,played);
        GaplessAdvancedForPlayback?.Invoke(next,generation,transition);
        GaplessAdvanced?.Invoke(next);
    }

    void ClearFadeLocked()
    {
        if(tail==0)return;
        var outgoing=tail;
        tail=0;
        BassMix.MixerRemoveChannel(outgoing);
        if(_currentHandle!=0)BassMix.ChannelSetEnvelope(_currentHandle,MixEnvelope.Volume,[],0);
    }
    object FadeMeters()
    {
        lock(_lock)
        {
            float outgoing=0, incoming=1;
            if(tail!=0)
            {
                BassMix.ChannelGetEnvelopePosition(tail,MixEnvelope.Volume,ref outgoing);
                BassMix.ChannelGetEnvelopePosition(_currentHandle,MixEnvelope.Volume,ref incoming);
            }
            return new {active=tail!=0,outgoing,incoming};
        }
    }
}
