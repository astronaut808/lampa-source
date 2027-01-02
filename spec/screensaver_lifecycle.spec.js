import {describe, expect, test, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

function layer(){
    let finish
    const complete=()=>{
        let callback=finish
        finish=null
        if(callback) callback()
    }
    return {
        append:vi.fn(),fadeIn:vi.fn(),fadeOut:vi.fn((time,done)=>{finish=done}),
        removeClass:vi.fn(),on:vi.fn(),complete,
        stop:vi.fn(function(clear,end){if(end)complete(); return this})
    }
}

describe('screensaver lifecycle', ()=>{
    test('stops work immediately, keeps the outgoing view during fade and does not destroy a reopened view', ()=>{
        let current=layer()
        class View{ create(){} render(){return {}} quiesce(){this.stopped=true} destroy(){this.destroyed=(this.destroyed || 0)+1} }
        let Screensaver=loadBrowserModule('src/interaction/screensaver.js',{
            Subscribe:()=>({send:vi.fn(),follow:vi.fn()}), Storage:{field:key=>key === 'screensaver_type' ? 'aerial' : false},
            Aerial:View, Nature:View, Chrome:View, Cub:View, Keypad:{listener:{follow:vi.fn()}},
            $:value=>value === 'body' ? {append:vi.fn()} : current, window:{}, setTimeout:vi.fn(), clearTimeout:vi.fn()
        }).constructor
        let saver=new Screensaver()
        saver.html=current
        saver.resetTimer=vi.fn()
        saver.stopSlideshow()
        expect(saver.resetTimer).toHaveBeenCalledOnce()
        expect(saver.listener.send).toHaveBeenCalledWith('stop',{})
        expect(current.fadeOut).not.toHaveBeenCalled()
        for(let i=0;i<10;i++){
            saver.show(); let view=saver.screensaver
            saver.stopSlideshow(); saver.stopSlideshow()
            expect(view.stopped).toBe(true)
            expect(view.destroyed).toBeUndefined()
            current.complete()
            expect(view.destroyed).toBe(1)
        }
        saver.show(); let old=saver.screensaver
        saver.stopSlideshow()
        saver.show(); let next=saver.screensaver
        expect(old.destroyed).toBe(1)
        expect(next.destroyed).toBeUndefined()
        saver.stopSlideshow(); saver.stopSlideshow(); current.complete()
        expect(next.destroyed).toBe(1)
    })

    test('does not revive aerial after its network callback and removes time subscriptions', ()=>{
        let network, time={tik:vi.fn(),destroy:vi.fn()}, video={addEventListener:vi.fn(),pause:vi.fn(),removeAttribute:vi.fn(),load:vi.fn()}
        let wrap={prepend:vi.fn(),find:()=>({remove:vi.fn(),after:vi.fn()}),remove:vi.fn()}
        let Aerial=loadBrowserModule('src/interaction/screensaver/aerial.js',{
            Template:{get:()=>wrap}, Utils:{time:()=>time,capitalizeFirstLetter:value=>value}, Storage:{get:()=>[],set:vi.fn()},
            Network:class {constructor(){network=this} clear=vi.fn(); silent=vi.fn((url, done)=>this.done=done)},
            $:value=>String(value).startsWith('<video') ? [video] : ({find:()=>({}),toggleClass:vi.fn(),text:vi.fn(),remove:vi.fn()}), clearTimeout:vi.fn()
        })
        let saver=new Aerial(); saver.create(); saver.destroy(); network.done([{src:{H2641080p:'http://example.invalid/a.mp4'}}])
        expect(time.destroy).toHaveBeenCalledOnce()
        expect(network.clear).toHaveBeenCalledOnce()
        expect(video.pause).toHaveBeenCalledOnce()
        expect(video.removeAttribute).toHaveBeenCalledWith('src')
        expect(video.load).toHaveBeenCalledOnce()
    })

    function cub(){
        let time={tik:vi.fn(),destroy:vi.fn()}, resolveCache, video={pause:vi.fn(),removeAttribute:vi.fn(),load:vi.fn(),play:vi.fn()}
        let wrap={prepend:vi.fn(),find:()=>({remove:vi.fn()}),remove:vi.fn()}
        const xhrs=[]
        class FixtureXhr {
            constructor(){xhrs.push(this)}
            open=vi.fn()
            send=vi.fn()
            abort=vi.fn(()=>this.onabort())
        }
        const URL={createObjectURL:vi.fn(()=> 'blob:fixture'),revokeObjectURL:vi.fn()}
        const addData=vi.fn(()=>Promise.resolve())
        let Cub=loadBrowserModule('src/interaction/screensaver/cub.js',{
            Template:{get:()=>wrap}, Utils:{protocol:()=>'',fixMirrorLink:x=>x,addUrlComponent:x=>x,time:()=>time},
            Storage:{get:key=>key === 'account' ? {token:''} : ''}, Platform:{is:()=>false}, Manifest:{cub_domain:'example.invalid'},
            Cache:{getData:()=>new Promise(resolve=>resolveCache=resolve),addData},
            XMLHttpRequest:FixtureXhr, URL, Blob:class {}, encodeURIComponent:x=>x,
            $:value=>String(value).startsWith('<video') ? [video] : ({remove:vi.fn()})
        })
        let saver=new Cub(); saver.create()
        return {saver,time,video,wrap,resolveCache,xhrs,URL,addData}
    }

    const settle=()=>new Promise(resolve=>setImmediate(resolve))

    test('does not start a CUB request after closing before the cache read',async()=>{
        const {saver,time,video,wrap,resolveCache,xhrs}=cub()
        saver.destroy(); resolveCache(null); await settle()
        expect(time.destroy).toHaveBeenCalledOnce()
        expect(video.pause).not.toHaveBeenCalled()
        expect(xhrs).toHaveLength(0)
        expect(wrap.prepend).toHaveBeenCalledOnce()
    })

    test('aborts an in-flight CUB download and ignores a late successful callback',async()=>{
        const {saver,resolveCache,xhrs,URL,video,addData}=cub()
        resolveCache(null); await settle()
        expect(xhrs).toHaveLength(1)
        const xhr=xhrs[0]
        expect(xhr.send).toHaveBeenCalledOnce()
        saver.quiesce()
        expect(xhr.abort).toHaveBeenCalledOnce()
        xhr.status=200
        xhr.onload()
        await settle()
        expect(addData).not.toHaveBeenCalled()
        expect(URL.createObjectURL).not.toHaveBeenCalled()
        expect(video.play).not.toHaveBeenCalled()
        saver.destroy()
        expect(xhr.abort).toHaveBeenCalledOnce()
    })

    test('pauses a loaded CUB view before fade and revokes its blob at final removal',async()=>{
        const {saver,resolveCache,URL,video,wrap,time}=cub()
        let played
        video.play.mockReturnValue(new Promise(resolve=>{played=resolve}))
        resolveCache({cached:'video'}); await settle()
        expect(video.play).toHaveBeenCalledOnce()
        const hidePreload=saver.preload.remove
        saver.quiesce()
        expect(video.pause).toHaveBeenCalledOnce()
        expect(wrap.remove).not.toHaveBeenCalled()
        expect(URL.revokeObjectURL).not.toHaveBeenCalled()
        played(); await settle()
        expect(hidePreload).not.toHaveBeenCalled()
        saver.destroy(); saver.destroy()
        expect(video.removeAttribute).toHaveBeenCalledWith('src')
        expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fixture')
        expect(time.destroy).toHaveBeenCalledOnce()
    })

    test('keeps the existing direct CUB playback fallback after a failed download',async()=>{
        const {saver,resolveCache,xhrs,video,URL}=cub()
        resolveCache(null); await settle()
        xhrs[0].status=404
        xhrs[0].onload()
        await settle()
        expect(video.play).toHaveBeenCalledOnce()
        expect(URL.createObjectURL).not.toHaveBeenCalled()
        saver.destroy()
    })

    // Аудит 2027-01 ч.2 №10 (план 2.9): resetTimer вызывается на каждый timeupdate (~4/с)
    // и должен перевооружать таймер не чаще раза в 5с, но сразу после показа/скрытия слайдшоу
    test('throttles idle resets to 5s while armed and re-arms immediately after the slideshow stops', ()=>{
        let now=0, armed=0, cleared=0, fired
        let Screensaver=loadBrowserModule('src/interaction/screensaver.js',{
            Subscribe:()=>({send:vi.fn(),follow:vi.fn()}),
            Storage:{field:key=>({screensaver:true,screensaver_time:1,screensaver_type:'chrome'})[key]},
            Keypad:{listener:{follow:vi.fn()}},
            Nature:class{create(){} render(){return {}} destroy(){}},
            Chrome:class{create(){} render(){return {}} destroy(){}},
            Cub:class{}, Aerial:class{}, $:v=>v==='body'?{append:vi.fn()}:layer(), window:{},
            Date:{now:()=>now},
            setTimeout:cb=>{armed++; fired=cb; return armed},
            clearTimeout:()=>{cleared++}
        }).constructor
        const saver=new Screensaver()
        saver.html=layer()
        saver.enabled=true

        saver.resetTimer()
        expect(armed).toBe(1)
        const clearedAtArm=cleared

        for(let i=1;i<20;i++){ now=i*250; saver.resetTimer() } // ~5с тиков timeupdate
        expect(armed).toBe(1)
        expect(cleared).toBe(clearedAtArm)

        now=5000; saver.resetTimer()                          // дальше 5с — обычное перевооружение
        expect(armed).toBe(2)

        now=65000; fired()                                    // таймер сработал — показано слайдшоу
        expect(saver.worked).toBe(true)
        now=65100; saver.resetTimer()                         // активность во время слайдшоу — без перевооружения
        expect(armed).toBe(2)

        saver.stopSlideshow()                                 // закрытие <5с после последнего сброса
        expect(armed).toBe(3)                                 // обратный отсчёт обязан возобновиться сразу
    })

    // Аудит 2027-01 ревью F6: тот же троттлинг не имеет права удерживать взведённый таймер,
    // когда скринсейвер уже недоступен (выключен / выключено поле / уже показал)
    test('disabling within the 5s throttle window disarms the pending timer', ()=>{
        let now=0, armed=0, timers=new Map(), next=0
        let Screensaver=loadBrowserModule('src/interaction/screensaver.js',{
            Subscribe:()=>({send:vi.fn(),follow:vi.fn()}),
            Storage:{field:key=>({screensaver:true,screensaver_time:1,screensaver_type:'chrome'})[key]},
            Keypad:{listener:{follow:vi.fn()}},
            Nature:class{create(){} render(){return {}} destroy(){}},
            Chrome:class{create(){} render(){return {}} destroy(){}},
            Cub:class{}, Aerial:class{}, $:v=>v==='body'?{append:vi.fn()}:layer(), window:{},
            Date:{now:()=>now},
            setTimeout:(cb)=>{armed++; timers.set(++next, cb); return next},
            clearTimeout:(id)=>timers.delete(id)
        }).constructor

        const saver=new Screensaver()
        saver.html=layer()
        saver.enabled=true
        saver.resetTimer()
        expect(armed).toBe(1)

        now=1000; saver.toggle(false)                         // выключение через 1с (<5с)
        expect(saver.timer).toBe(null)
        expect(timers.size).toBe(0)                           // pending timer really disarmed, not just nulled

        now=59000; [...timers.values()].forEach(f=>f())       // штатный момент сработки — очереди не осталось
        expect(timers.size).toBe(0)
        expect(saver.worked).toBe(false)                      // показ не должен состояться
    })
})
