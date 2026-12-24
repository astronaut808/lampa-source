import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

function setup(){
    let now = 0, tick, probe, callback, visibility, started = true
    const document = {
        hidden:false,
        addEventListener:(name, fn)=>visibility = fn,
        removeEventListener:vi.fn()
    }
    const clearInterval = vi.fn()
    const create = loadBrowserModule('src/utils/playback_smoothness.js', {
        document, performance:{now:()=>now}, clearInterval,
        setInterval:(fn, interval)=>{
            if(interval === 250){probe = fn; return 2}
            tick = fn
            return 1
        }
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
    function step(advance = 250, interval = 250){
        now += interval
        video.currentTime += advance / 1000
        probe()
    }
    function present(offset, count, mediaTime, delay=1){
        const presentationTime = now + offset
        callback(presentationTime + delay, {presentationTime, presentedFrames:count, mediaTime})
    }
    return {video, document, visibility, observer, second, step, probe, present, clearInterval,
        stop:()=>{started=false}, pending:()=>callback}
}

describe('VIDAA cadence', ()=>{
    it('measures confirmed media clock stops without inferring frame drops', ()=>{
        const s = setup()
        for(let i=0;i<13;i++) s.step()
        expect(s.observer.state.clock_stops).toBe(0)
        for(let i=0;i<4;i++) s.step(0)
        expect(s.observer.state.clock_stops).toBe(0)
        s.step()
        for(let i=0;i<3;i++) s.step(0)
        s.step()
        expect(s.observer.state).toMatchObject({clock_stops:2, max_clock_stop_ms:1000, fps:null, dropped:null, gaps:null})
    })

    it.each([50, 200])('detects stops starting %i ms after the preceding sample', phase=>{
        for(const duration of [1000, 2000, 5000]){
            const s = setup()
            for(let i=0;i<24;i++) s.step()
            s.step(phase)
            for(let i=250;i<duration;i+=250) s.step(0)
            s.step(250 - phase)
            s.step()
            expect(s.observer.state).toMatchObject({clock_stops:1, max_clock_stop_ms:duration})
        }
    })

    it('requires normal progress after a partial restart and rejects a jump', ()=>{
        const s = setup()
        for(let i=0;i<24;i++) s.step()
        for(let i=0;i<4;i++) s.step(0)
        s.step(50)
        expect(s.observer.state.clock_stops).toBe(0)
        s.step(1000)
        s.step()
        expect(s.observer.state.clock_stops).toBe(0)
    })

    it.each(['paused','seeking','hidden','control','delay','jump','ended'])('discards an interrupted clock window on %s', reason=>{
        const s = setup()
        for(let i=0;i<13;i++) s.step()
        for(let i=0;i<3;i++) s.step(0)
        if(reason === 'hidden'){s.document.hidden = true; s.visibility()}
        else if(reason === 'control') s.observer.reset()
        else if(reason === 'delay') s.step(0, 500)
        else if(reason === 'jump') s.step(3000)
        else s.video[reason] = true
        s.step(0)
        s.document.hidden = s.video.paused = s.video.seeking = s.video.ended = false
        s.step()
        expect(s.observer.state.clock_stops).toBe(0)
    })

    it('does not count startup or a whole-second quantized clock', ()=>{
        const s = setup()
        for(let i=0;i<8;i++) s.step(0)
        for(let i=0;i<40;i++) s.step(i%4 === 3 ? 1000 : 0)
        expect(s.observer.state.clock_stops).toBeNull()
    })

    it('excludes the control grace period and rearms only on sustained progress', ()=>{
        const s = setup()
        for(let i=0;i<13;i++) s.step()
        s.observer.resetControl()
        for(let i=0;i<13;i++) s.step()
        for(let i=0;i<4;i++) s.step(0)
        s.step()
        expect(s.observer.state.clock_stops).toBe(0)
        for(let i=0;i<13;i++) s.step()
        for(let i=0;i<3;i++) s.step(0)
        s.step()
        expect(s.observer.state.clock_stops).toBe(1)
    })

    it('discards an incomplete stop when currentTime becomes unavailable', ()=>{
        const s = setup()
        for(let i=0;i<13;i++) s.step()
        for(let i=0;i<3;i++) s.step(0)
        const position = s.video.currentTime
        Object.defineProperty(s.video, 'currentTime', {configurable:true, get(){throw new Error('unavailable')}})
        expect(()=>s.probe()).not.toThrow()
        Object.defineProperty(s.video, 'currentTime', {value:position, writable:true})
        s.step()
        expect(s.observer.state.clock_stops).toBe(0)
    })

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
            expect(s.clearInterval).toHaveBeenCalledWith(2)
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
