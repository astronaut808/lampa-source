import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

function setup(){
    let now = 0, tick, callback, visibility, started = true
    const document = {
        hidden:false,
        addEventListener:(name, fn)=>visibility = fn,
        removeEventListener:vi.fn()
    }
    const clearInterval = vi.fn()
    const create = loadBrowserModule('src/utils/playback_smoothness.js', {
        document, performance:{now:()=>now}, clearInterval,
        setInterval:fn=>{tick = fn; return 1}
    })
    const quality = {totalVideoFrames:0, droppedVideoFrames:0}
    const video = {
        paused:false, readyState:4, playbackRate:1, currentTime:1,
        getVideoPlaybackQuality:()=>quality,
        requestVideoFrameCallback:vi.fn(fn=>{callback = fn; return 0}),
        cancelVideoFrameCallback:vi.fn()
    }
    const observer = create(video, ()=>started)
    function second(total=0, dropped=0, interval=1000){
        now += interval
        video.currentTime += interval / 1000
        quality.totalVideoFrames = total
        quality.droppedVideoFrames = dropped
        tick()
    }
    function present(offset, count, mediaTime, delay=1){
        const presentationTime = now + offset
        callback(presentationTime + delay, {presentationTime, presentedFrames:count, mediaTime})
    }
    return {video, document, visibility, observer, second, present, clearInterval,
        stop:()=>{started=false}, pending:()=>callback}
}

describe('VIDAA cadence', ()=>{
    it('treats zero-only APIs as unavailable even after a callback', ()=>{
        const s = setup()
        for(let i=0;i<4;i++) s.second()
        s.present(10,0,5)
        expect(s.observer.state).toMatchObject({fps:null, dropped:null, gaps:null})
    })

    it('uses advancing quality counters, distinguishes measured zero and rejects resets', ()=>{
        const s = setup()
        for(let i=1;i<=4;i++) s.second(i*25)
        expect(s.observer.state).toMatchObject({fps:25, source:'quality', dropped:0})
        s.second(125,2)
        expect(s.observer.state).toMatchObject({fps:23, dropped:2})
        s.second(2)
        expect(s.observer.state).toMatchObject({fps:null, dropped:null})
    })

    it('counts only short gaps between consecutive presentations and reports delayed callbacks separately', ()=>{
        const s = setup()
        for(let i=0;i<4;i++) s.second()
        s.present(10,1,5)
        s.present(150,2,5.04)
        s.present(300,3,5.08,70)
        s.present(450,4,5.12)
        s.present(600,8,5.28)
        s.present(800,13,5.48)
        s.present(1010,18,5.68)
        expect(s.observer.state).toMatchObject({fps:17, source:'presented', gaps:1, max_gap_ms:140, delayed_callbacks:1})
        expect(s.video.requestVideoFrameCallback).toHaveBeenCalledTimes(7)
        for(let i=0;i<4;i++) s.second()
        expect(s.video.requestVideoFrameCallback).toHaveBeenCalledTimes(7)
        s.second()
        expect(s.video.requestVideoFrameCallback).toHaveBeenCalledTimes(8)
    })

    it.each(['paused','seeking','ended','hidden','control','freeze','destroy'])('ignores a burst interrupted by %s', reason=>{
        const s = setup()
        for(let i=0;i<4;i++) s.second()
        s.present(10,1,5)
        const stale = s.pending()
        if(reason === 'hidden'){s.document.hidden = true; s.visibility()}
        else if(reason === 'control') s.observer.reset()
        else if(reason === 'destroy') s.observer.destroy()
        else if(reason !== 'freeze') s.video[reason] = true
        const time = reason === 'freeze' ? 4610 : 4150
        stale(time+1,{presentationTime:time, presentedFrames:2, mediaTime:5.04})
        expect(s.observer.state).toMatchObject({fps:null, gaps:null})
        if(reason === 'destroy'){
            expect(s.clearInterval).toHaveBeenCalledWith(1)
            expect(s.document.removeEventListener).toHaveBeenCalledWith('visibilitychange',s.visibility)
            expect(s.video.cancelVideoFrameCallback).toHaveBeenCalledWith(0)
        }
    })

    it('keeps quality FPS and timer measurements when callback media time is stuck', ()=>{
        const s = setup()
        for(let i=1;i<=4;i++) s.second(i*25)
        s.present(10,1,0)
        s.present(50,2,0)
        expect(s.observer.state).toMatchObject({fps:25, source:'quality', dropped:0, gaps:null})
        s.second(130,0,1200)
        expect(s.observer.state).toMatchObject({fps:25, late_ticks:1, max_tick_lag_ms:200})
        expect(s.video.requestVideoFrameCallback).toHaveBeenCalledTimes(2)
    })

    it('keeps a sub-500 ms gap within the persisted range', ()=>{
        const s = setup()
        for(let i=0;i<4;i++) s.second()
        s.present(10,1,5)
        s.present(509.6,2,5.04)
        expect(s.observer.state).toMatchObject({gaps:1, max_gap_ms:499})
    })

    it('measures late sampling ticks separately during stable playback', ()=>{
        const s = setup()
        s.second(0,0,1200)
        for(let i=0;i<4;i++) s.second()
        s.second(0,0,1150)
        s.second(0,0,1250)
        expect(s.observer.state).toMatchObject({late_ticks:2, max_tick_lag_ms:250, delayed_callbacks:0})
        s.observer.reset()
        s.second(0,0,1400)
        s.document.hidden = true
        s.second(0,0,1500)
        expect(s.observer.state).toMatchObject({late_ticks:2, max_tick_lag_ms:250})
    })

    it('skips startup and clock jumps', ()=>{
        const s = setup()
        s.stop()
        for(let i=0;i<5;i++) s.second(i*25)
        expect(s.video.requestVideoFrameCallback).not.toHaveBeenCalled()
        expect(s.observer.state.fps).toBeNull()
    })
})
