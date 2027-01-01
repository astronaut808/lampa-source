import {describe,expect,it,vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Subscribe from '../src/utils/subscribe'
import Arrays from '../src/utils/arrays'

class Media {
    constructor(){
        this.events=new Map();this.removed=[];this.paused=false;this.seeking=false
        this.muted=false;this.volume=.8;this.playbackRate=1;this.currentTime=10;this.readyState=4
        this.play=vi.fn(()=>Promise.resolve());this.pause=vi.fn(()=>{this.paused=true})
        this.removeAttribute=vi.fn();this.load=vi.fn()
    }
    addEventListener(name,fn){this.events.set(name,fn)}
    removeEventListener(name,fn){if(this.events.get(name)===fn)this.events.delete(name);this.removed.push(fn)}
    emit(name){this.events.get(name)?.()}
}

function sync(muted=false,playResult=()=>Promise.resolve()){
    const video=new Media(),audios=[]
    video.muted=muted
    const module=loadBrowserModule('src/interaction/player/audio_sync.js',{
        Video:{video:()=>video},Date,console,
        Audio:class extends Media{constructor(){super();this.play=vi.fn(playResult);audios.push(this)}}
    })
    return {module,video,audios}
}

describe('external audio synchronization safety',()=>{
    it.each([false,true])('retains user mute across start and stop: muted=%s',async muted=>{
        const s=sync(muted),failed=vi.fn()
        s.module.start('http://media.invalid/audio.mp3',failed)
        expect(s.video.muted).toBe(true)
        expect(s.audios[0].muted).toBe(muted)
        s.module.stop()
        expect(s.video.muted).toBe(muted)
        expect(s.module.active()).toBe(false)
        expect(s.video.events.size).toBe(0)
        expect(s.audios[0].events.size).toBe(0)
        await Promise.resolve()
        expect(failed).not.toHaveBeenCalled()
    })

    it.each(['NotAllowedError','NotSupportedError'])('falls back once when play rejects with %s',async name=>{
        const s=sync(false,()=>Promise.reject(Object.assign(new Error('fixture'),{name}))),failed=vi.fn()
        s.module.start('http://media.invalid/audio.mp3',failed)
        const oldError=s.audios[0].events.get('error')
        await Promise.resolve()
        oldError()
        expect(failed).toHaveBeenCalledOnce()
        expect(s.video.muted).toBe(false)
        expect(s.module.active()).toBe(false)
    })

    it('does not treat intentional pause interruption as a fatal audio failure',async()=>{
        let reject
        const s=sync(false,()=>new Promise((_,r)=>{reject=r})),failed=vi.fn()
        s.module.start('http://media.invalid/audio.mp3',failed)
        s.video.emit('waiting')
        reject(Object.assign(new Error('interrupted by pause'),{name:'AbortError'}))
        await Promise.resolve()
        expect(failed).not.toHaveBeenCalled()
        expect(s.module.active()).toBe(true)
        expect(s.video.muted).toBe(true)
        s.module.stop()
    })

    it('ignores old error callbacks and play rejection after a new audio starts',async()=>{
        const rejects=[]
        const s=sync(false,()=>new Promise((_,reject)=>rejects.push(reject))),oldFailure=vi.fn(),newFailure=vi.fn()
        s.module.start('http://media.invalid/first.mp3',oldFailure)
        const oldError=s.audios[0].events.get('error')
        s.module.start('http://media.invalid/second.mp3',newFailure)
        oldError();rejects[0](new Error('old source failure'))
        await Promise.resolve()
        expect(s.module.active()).toBe(true)
        expect(s.audios[1].pause).not.toHaveBeenCalled()
        expect(s.video.muted).toBe(true)
        expect(oldFailure).not.toHaveBeenCalled();expect(newFailure).not.toHaveBeenCalled()
        s.module.stop()
    })
})

function menu(){
    class Box {
        constructor(){this[0]={};this.classes=new Set();this.events={}}
        find(){return new Box()} text(){return this} css(){return this} data(){return this}
        on(name,fn){this.events[name]=fn;return this} append(){return this} empty(){return this}
        addClass(name){this.classes.add(name);return this} removeClass(name){this.classes.delete(name);return this}
        toggleClass(name,value){value?this.classes.add(name):this.classes.delete(name);return this}
        hasClass(name){return this.classes.has(name)} remove(){return this}
    }
    const body=new Box(),items=[],buttons={}
    const Controller={enabled:()=>({name:'player_panel'}),toggle:vi.fn(),add:vi.fn(),windowOpen:()=>1,windowClose:vi.fn()}
    const Select=loadBrowserModule('src/interaction/select.js',{
        Subscribe,Controller,window:{innerWidth:1000},$:()=>body,
        Lampa:{Listener:Subscribe()}, // upstream 3.5.8: select.init() follows Lampa.Listener 'resize_end'
        Activity:{mixState:vi.fn()},Utils:{capitalizeFirstLetter:x=>x},DeviceInput:{},
        Template:{get:(_,data)=>{const box=new Box();if(data)items.push({data,box});return box}},
        Scroll:class{render(){return new Box()}body(){return new Box()}clear(){items.length=0}reset(){}append(){}addSwipeDown(){}}
    })
    Select.init()
    const listener=Subscribe()
    const Option=loadBrowserModule('src/interaction/player/panel/option.js',{
        Select,Controller,listener,Arrays,Lang:{translate:x=>x},Utils:{},
        Html:{elem:name=>buttons[name] ||= new Box()}
    })
    Option.init()
    return {Select,Option,Controller,listener,items,open:()=>buttons.tracks.events['hover:enter']()}
}

describe('external-to-embedded selection integration',()=>{
    it.each(['hls','native'])('uses real Select dispatch and Option selection for %s audio, including failed external fallback',kind=>{
        const ui=menu(),Player={listener:Subscribe()},requests=[],start=vi.fn(),stop=vi.fn()
        let selectedId=0
        let enabled=true
        const track={id:0,selected:true,name:'Embedded'}
        Object.defineProperty(track,'enabled',{get:()=>kind==='hls'?undefined:enabled,set:value=>{enabled=value;if(value)selectedId=track.id}})
        const Video={listener:Subscribe(),video:()=>({tagName:'VIDEO',audioTracks:[]})}
        const module=loadBrowserModule('src/interaction/player/audio_external.js',{
            Player,Video,CustomConfig:{externalTorrentAudioEnabled:true},
            Panel:{listener:ui.listener,setTracks:ui.Option.setTracks},AudioSync:{start,stop},
            Reguest:class{clear(){}timeout(){}silent(url,done){requests.push(done)}},
            Torserver:{url:()=> 'http://ts'},SubsTorserver:{available:()=>true,fileIndex:()=>0},
            Platform:{is:()=>false},Storage:{field:()=>false},Lang:{translate:x=>x},languageName:x=>x,Noty:{show:vi.fn()}
        })
        module.init()
        Player.listener.send('start',{torrent_hash:'first',url:'http://ts/stream?index=0'})
        Video.listener.send('tracks',{tracks:[track]})
        requests[0]([{name:'<img src=x onerror=alert(1)>.mp3',lang:'<b>EN</b>',format:'<svg onload=x>',url:'/audio.mp3'}])
        ui.open()
        expect(ui.items[1].data.title).toContain('&lt;img')
        expect(ui.items[1].data.title).not.toContain('<img')
        ui.items[1].box.events['hover:enter']()
        expect(start).toHaveBeenCalledOnce()
        // Native tracks are disabled by Option's selection transaction. A failed
        // external file must restore the preceding embedded track, not silence it.
        start.mock.calls[0][1]()
        expect(enabled).toBe(true)
        expect(track.selected).toBe(true)
        ui.open()
        ui.items[1].box.events['hover:enter']()
        stop.mockClear()
        selectedId=-1
        ui.open()
        ui.items[0].box.events['hover:enter']()
        expect(selectedId).toBe(0)
        expect(track.selected).toBe(true)
        expect(stop).toHaveBeenCalledOnce()
        expect(ui.Controller.toggle).toHaveBeenLastCalledWith('player_panel')
        expect(ui.Select.opened()).toBe(false)
    })

    it('escapes external Gst metadata without changing embedded audio selection',()=>{
        const Player={listener:Subscribe(),playdata:()=>data},data={torrent_hash:'hash',url:'http://ts/gst/hash/master.m3u8?index=0'}
        const requests=[],setTracks=vi.fn()
        const module=loadBrowserModule('src/interaction/player/gst_audio.js',{
            Player,CustomConfig:{externalTorrentAudioEnabled:true},
            Video:{listener:Subscribe(),video:()=>({tagName:'VIDEO'})},
            Reguest:class{clear(){}timeout(){}silent(url,done){requests.push(done)}},
            Torserver:{url:()=> 'http://ts'},SubsTorserver:{fileIndex:()=>0},
            Platform:{is:()=>false},Storage:{field:()=>false},Panel:{setTracks},
            Lang:{translate:x=>x},languageName:x=>x,channelLayout:()=>'',parseGst:x=>x,setTimeout,clearTimeout
        })
        module.init();Player.listener.send('start',data)
        requests[0]({tracks:[{type:'audio',lang:'en',title:'Embedded'}]})
        requests[1]([{title:'<img src=x onerror=alert(1)>.mka',lang:'<b>EN</b>',format:'<svg onload=x>'}])
        const tracks=setTracks.mock.calls[0][0]
        expect(tracks[0].selected).toBe(true)
        expect(tracks[1].language).toContain('&lt;b&gt;')
        expect(tracks[1].label).toContain('&lt;img')
        expect(tracks[1].extra.fourCC).toContain('&lt;SVG')
        expect(data.url).not.toContain('audio=')
    })
})

describe('player disclaimer settings target',()=>{
    it.each([
        ['player_torrent',true,false,'[data-name="player_torrent"]'],
        ['player',false,false,'[data-name="player"]'],
        ['player_torrent',true,true,'[data-name="player"]']
    ])('opens the correct persisted selector: %s torrent=%s missing=%s', (field,torrent,missing,expected)=>{
        const Settings={listener:Subscribe(),create:vi.fn()},Modal={open:vi.fn(),close:vi.fn()},trigger=vi.fn(),Controller={toggle:vi.fn(),enabled:()=>({name:'settings_component'})}
        const module=loadBrowserModule('src/interaction/player/disclaimer.js',{
            Settings,Modal,Controller,Lang:{translate:x=>x},$:()=>({}),
            Storage:{field:()=> 'inner'},Platform:{is:()=>false},Torserver:{gstWork:()=>false}
        })
        module.show(vi.fn(),field,torrent)
        Modal.open.mock.calls[0][0].buttons.at(-1).onSelect()
        expect(Settings.create).toHaveBeenCalledWith('player')
        Settings.listener.send('open',{name:'player',body:{find:selector=>({length:missing && selector.includes('player_torrent')?0:1,trigger:()=>trigger(selector)})}})
        expect(trigger).toHaveBeenCalledWith(expected)
    })
})
