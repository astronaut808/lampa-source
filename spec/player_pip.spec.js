import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
import Subscribe from '../src/utils/subscribe'
import * as Observer from '../src/utils/playback_observer'

// Execute the real modules with isolated browser/platform boundaries. No player
// functions are extracted or replaced by copies of the implementation.
function loadModule(path, globals, overrides){
    const source = fs.readFileSync(new URL(path, import.meta.url), 'utf8')
    const bindings = {}
    for(const match of source.matchAll(/^import (\w+) from .+$/gm)){
        bindings[match[1]] = {
            init: vi.fn(), render: ()=>node(), listener: Subscribe()
        }
    }
    const code = source.replace(/^import [\s\S]*? from ['"][^'"]+['"]\s*$/gm, '')
        .replace('export default', 'globalThis.moduleResult =')
    const context = {...globals, ...bindings, ...overrides}
    vm.runInNewContext(code, context, {filename: path})
    return context.moduleResult
}

function node(){
    const result = {attached: false, children: []}
    for(const name of ['on', 'attr', 'toggleClass', 'removeClass', 'addClass', 'css', 'text']){
        result[name] = vi.fn(()=>result)
    }
    result.find = ()=>node()
    result.hasClass = vi.fn(()=>false)
    result.append = vi.fn(child=>{result.children.push(child);child.attached = true;return result})
    result.empty = vi.fn(()=>{result.children = [];return result})
    result.detach = vi.fn(()=>{result.attached = false;return result})
    result.parent = ()=>({length: result.attached ? 1 : 0})
    return result
}

function setup({vidaa, engine = 'native', normalization = false, gst = false, deferredHls = false} = {}){
    const root = node(), videoRoot = node(), display = node(), body = node()
    const subtitlesRoot = node()
    videoRoot.find = selector=>selector === '.player-video__display' ? display : selector === '.player-video__subtitles' ? subtitlesRoot : node()
    const videos = [], reports = [], settings = {player_normalization: normalization}
    const document = {
        hidden: false, pictureInPictureElement: null,
        addEventListener:vi.fn(), removeEventListener:vi.fn(),
        exitPictureInPicture: vi.fn(async()=>{document.pictureInPictureElement = null}),
        createElement: ()=>({set href(value){this.host = new URL(value).host;this.pathname = new URL(value).pathname}})
    }
    const Player = {}, playlist = [{url: 'https://test.invalid/one.mp4'}, {url: 'https://test.invalid/two.mp4'}]
    const Playlist = {init: vi.fn(), listener: Subscribe(), get: ()=>playlist, set: vi.fn()}
    const Platform = {is: ()=>false, macOS: ()=>false, desktop: ()=>false, get: ()=> 'vidaa'}
    const globals = {
        document, Date, Math, performance:{now:()=>Date.now()}, setTimeout, clearTimeout, setInterval, clearInterval,
        console: {log: vi.fn(), error: vi.fn()},
        navigator: {userAgent: 'Hisense VIDAA test'},
        Lampa: {Listener: Subscribe(), Platform, Activity: {active: ()=>null}},
        Hls: {isSupported: ()=>true}, dashjs: {},
        window: {location: {assign: vi.fn()}},
        XMLHttpRequest: class {
            open(){} setRequestHeader(){}
            send(body){reports.push(JSON.parse(body))}
        }
    }
    const Template = {get: name=>name === 'player' ? root : videoRoot}
    const Storage = {field: key=>settings[key], get: (key, fallback)=>settings[key] ?? fallback, set: vi.fn()}
    const Controller = {add: vi.fn(), toggle: vi.fn(), clear: vi.fn()}
    const TV = {init: vi.fn(), listener: Subscribe(), playning: ()=>false}
    const tube = {register: vi.fn(), verify: src=>src.includes('youtube.com') ? {
        create: callback=>{const box = $('<video>');callback(box[0]);return box}
    } : false}
    const normalizationInstances = []
    function Normalization(){
        const instance = {attach: vi.fn(), destroy: vi.fn()}
        normalizationInstances.push(instance)
        return instance
    }
    function $(value){
        if(value === 'body') return body
        if(typeof value !== 'string' || !value.startsWith('<video')) return node()
        const events = {}
        const video = {
            tagName:'VIDEO',
            currentTime: 0, duration: 100, paused: true, ended: false, seeking: false,
            readyState: 4, networkState: 1, videoWidth: 1920, videoHeight: 1080,
            buffered: {length: 1, start: ()=>0, end: ()=>20}, textTracks: [], audioTracks: [],
            canPlayType: ()=> 'probably',
            addEventListener: vi.fn((name, callback)=>{(events[name] ||= []).push(callback)}),
            play: vi.fn(()=>{video.paused = false}), pause: vi.fn(()=>{video.paused = true}),
            load: vi.fn(), removeAttribute: vi.fn(),
            requestVideoFrameCallback: vi.fn(()=>1), cancelVideoFrameCallback: vi.fn(),
            emit: name=>(events[name] || []).slice().forEach(callback=>callback.call(video, {}))
        }
        videos.push(video)
        return Object.assign(node(), {0: video})
    }
    globals.$ = $
    const hls = {
        update: vi.fn(),
        destroy: vi.fn(()=>engine === 'hls'), destroyParser: vi.fn(), setupAudioTracks: ()=>null, buildLevels: ()=>null,
        detach: vi.fn(()=>true), attach: vi.fn(()=>true),
        shouldUseProgram: ()=>({use_program: engine === 'hls', hls_native: true, options:vidaa}),
        createProgram: vi.fn((src, video, data, callbacks)=>{video.src = src;if(!deferredHls)callbacks.play()}),
        createParser: vi.fn((src,data,callbacks)=>callbacks.load(src)),
        audioTracks: ()=>null, currentLevel: ()=>undefined
    }
    const dash = {
        destroy: vi.fn(()=>engine === 'dash'), audioTracks: ()=>null, currentLevel: ()=>undefined, setupAudioTracks: ()=>null, buildLevels: ()=>null,
        create: vi.fn((src, video)=>{video.src = src})
    }
    // upstream 3.5.8: video.js now routes raw MPEG-TS through mpegts.js; disabled here to keep vanilla load paths
    const ts = {supported: ()=>false, match: ()=>false, probable: ()=>false, sniff: vi.fn(), create: vi.fn(), destroy: vi.fn(), isActive: ()=>false}
    const webos = {setup: vi.fn(), destroy: vi.fn(), isActive: ()=>false, audioTracks: ()=>null, handleLoaded: ()=>false}
    const Video = loadModule('../src/interaction/player/video.js', globals, {
        Template, Storage, Controller, Platform, TV, Player, Tube: tube,
        createSmoothness: loadModule('../src/utils/playback_smoothness.js', globals, {}),
        Subscribe, Normalization, HlsStream: hls, DashStream: dash, TsStream: ts, WebOSManager: webos,
        Activity: {active: ()=>null}, // upstream 3.5.8 loudnessId() reads Activity.active()
        Arrays: {isArray:Array.isArray}, Utils: {isPWA:()=>false}, preferredSubtitle: ()=>null,
        Segments:{adjust:vi.fn(),update:vi.fn(),listener:Subscribe()}
    })
    // Scaling/speed are unrelated platform presentation boundaries.
    Video.size = vi.fn(); Video.speed = vi.fn()
    const Preroll = {show: (data, callback)=>callback()}
    const Timeline = {init: vi.fn(), destroy: vi.fn(), needToContinue: vi.fn(), resetContinue: vi.fn()}
    const gstRequests = []
    let gstTracks
    function Reguest(){
        this.clear = vi.fn()
        this.timeout = vi.fn()
        this.silent = (url,success,fail)=>gstRequests.push({url,success,fail})
    }
    const GstAudio = gst ? loadModule('../src/interaction/player/gst_audio.js', globals, {
        Player,Video,Reguest,Platform,Storage,Panel:{setTracks: tracks=>{gstTracks=tracks}},
        Torserver:{url:()=> 'http://test.invalid',toPlayUrl:url=>url}, SubsTorserver:{fileIndex:()=>0},
        parseGst: json=>json, Lang:{translate: key=>key}, languageName: key=>key,channelLayout:()=>''
    }) : {init:vi.fn(),isActive:()=>false}
    Object.assign(Player, loadModule('../src/interaction/player.js', globals, {
        Video, Template, Storage, Controller, Platform, TV, Playlist, Preroll, Timeline,
        Info: {init: vi.fn(), render: ()=>node(), loading: vi.fn()},
        PlaybackInfo: {init: vi.fn(), render: ()=>node(), isOpen: ()=>false},
        GstAudio,
        Subscribe, Background: {theme: vi.fn()}, Select: {opened: ()=>false},
        Disclaimer: {init: vi.fn(), needs: ()=>false}, Torserver: {toPlayUrl: url=>url,gstWork:()=>gst},
        Arrays: {isArray: Array.isArray, getKeys: Object.keys},
        InfusePlayer: {normalizePlayData: vi.fn(), resolveUrl: ()=> 'infuse://play', isTorrentStream: ()=>false}
    }))
    Player.init()
    globals.Lampa.Player = Player
    globals.Lampa.PlayerVideo = Video
    const Metrics = loadModule('../src/utils/playback_metrics.js', globals, {
        Manifest: {app_version: '3.3.4'}, CustomConfig: {playbackMetricsEnabled: true},
        ...Observer, mediaSample: Observer.sample
    })
    Metrics.init()
    const extension = engine === 'hls' ? 'm3u8' : engine === 'dash' ? 'mpd' : 'mp4'
    const first = {url: 'https://test.invalid/one.' + extension, title: 'Episode one'}
    const second = {url: 'https://test.invalid/two.' + extension, title: 'Episode two'}
    function start(){Player.play(first);Video.video().emit('playing')}
    function next(){Playlist.listener.send('select', {item: second})}
    return {Player, Video, Playlist, document, root, display, body, videos, reports, Preroll, Platform, subtitlesRoot,
        gstRequests, get gstTracks(){return gstTracks},
        hls, dash, tube, settings, globals, normalizationInstances, start, next, second}
}

beforeEach(()=>vi.useFakeTimers())
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers()})

describe('VIDAA playback reports', ()=>{
    it('captures HLS warning and fatal state before the next sample without overwriting playback errors', ()=>{
        const s = setup({engine:'hls', vidaa:{mode:'fixed'}})
        s.start()
        const video = s.Video.video()
        const callbacks = s.hls.createProgram.mock.calls[0][3]
        video.currentTime = 10
        video.buffered = {length:2, start:i=>[0,13][i], end:i=>[11,20][i]}
        video.readyState = 2
        video.seeking = true
        const warning = ()=>{
            callbacks.diagnostic({kind:'error',details:'bufferStalledError',fatal:false,reason:'https://secret'})
            callbacks.error('warning', false)
        }
        warning()
        video.currentTime = 15
        video.seeking = false
        video.readyState = 4
        vi.advanceTimersByTime(30000)
        const playing = s.reports.at(-1)
        expect(playing.outcome).toBe('playing')
        expect(playing.events).toMatchObject({error:'', fatal:false})
        expect(playing.diagnostics.hls).toMatchObject({error_count:1, warning_count:1, error_events:[{
            at_ms:0, details:'bufferStalledError', fatal:false, media_time_ms:10000, buffer_ahead_ms:1000,
            gap_ms:2000, seeking:true, paused:false, ready_state:2, control_active:true
        }]})
        callbacks.diagnostic({kind:'error',details:'fragLoadError',fatal:true})
        callbacks.error('fatal failure',true)
        warning()
        vi.advanceTimersByTime(30000)
        const failed = s.reports.at(-1)
        expect(failed.outcome).toBe('error')
        expect(failed.events).toMatchObject({error:'fatal failure',fatal:true})
        expect(failed.diagnostics.hls.error_events[1]).toMatchObject({fatal:true,media_time_ms:15000,buffer_ahead_ms:5000})
        s.Player.close()
    })

    it('retains the legacy error path for non-HLS failures', ()=>{
        const s = setup()
        s.start()
        s.Video.listener.send('error',{error:'device error',fatal:false})
        expect(s.reports.at(-1)).toMatchObject({outcome:'error',events:{error:'device error',fatal:false}})
        s.Player.close()
    })

    it('keeps real media errors and partial HLS snapshots when buffered ranges are unavailable', ()=>{
        const s = setup({engine:'hls'})
        s.start()
        const video = s.Video.video()
        const callbacks = s.hls.createProgram.mock.calls[0][3]
        video.error = {code:2, message:'network'}
        video.emit('error')
        video.currentTime = 6
        Object.defineProperty(video, 'buffered', {configurable:true, get(){throw new Error('unavailable')}})
        callbacks.diagnostic({kind:'error',details:'https://secret',fatal:false})
        callbacks.error('warning', false)
        Object.defineProperty(video, 'buffered', {value:{length:0}})
        vi.advanceTimersByTime(30000)
        const report = s.reports.at(-1)
        expect(report).toMatchObject({outcome:'error',events:{error:'code [2] details [NETWORK]',fatal:true}})
        expect(report.diagnostics.hls.error_events).toEqual([{
            at_ms:0, details:'', fatal:false, media_time_ms:6000, ready_state:4, seeking:false, paused:false, control_active:true
        }])
        s.Player.close()
    })

    it('retains a confirmed clock stop across waiting and playing with silent frame counters', ()=>{
        const s = setup({engine:'hls', vidaa:{mode:'fixed'}})
        s.start()
        const video = s.Video.video()
        video.playbackRate = 1
        video.getVideoPlaybackQuality = ()=>({totalVideoFrames:0,droppedVideoFrames:0})
        for(let i=0;i<24;i++){
            video.currentTime += 0.25
            vi.advanceTimersByTime(250)
        }
        video.readyState = 1
        video.emit('waiting')
        vi.advanceTimersByTime(1000)
        video.readyState = 4
        video.emit('playing')
        video.currentTime += 0.25
        vi.advanceTimersByTime(250)
        s.Player.close()
        expect(s.reports.at(-1).diagnostics.vidaa.smoothness).toMatchObject({
            clock_stops:1, max_clock_stop_ms:1000, fps:null, dropped:null, gaps:null
        })
        expect(vi.getTimerCount()).toBe(0)
    })

    it.each(['mp4','fallback'])('clears stale VIDAA data after %s switches within the attempt', target=>{
        const s = setup({engine:'hls', vidaa:{mode:'fixed',buffer:true,recovery:true}})
        s.start()
        const initial = s.reports.at(-1)
        expect(initial.diagnostics.vidaa.mode).toBe('fixed')
        const url = 'https://test.invalid/reserve.' + (target === 'mp4' ? 'mp4' : 'm3u8')
        if(target === 'mp4') s.Video.url(url)
        else s.hls.createProgram.mock.calls[0][3].load(url)
        s.Player.close()
        const closed = s.reports.at(-1)
        expect(closed.attempt_id).toBe(initial.attempt_id)
        expect(closed.stream.engine).toBe('native')
        expect(closed.diagnostics.vidaa).toBeUndefined()
    })

    it.each(['hls','native'])('records effective %s flags, preserves the final measurement and cleans up', engine=>{
        const s = setup({engine, vidaa:{mode:'fixed',buffer:true,recovery:true}})
        s.Player.play({url:'https://test.invalid/movie.m3u8'})
        const video = s.Video.video()
        video.playbackRate = 1
        video.currentTime = 1
        video.paused = false
        video.getVideoPlaybackQuality = ()=>({totalVideoFrames:video.currentTime*25, droppedVideoFrames:0})
        video.emit('playing')
        for(let i=0;i<4;i++){
            video.currentTime++
            vi.advanceTimersByTime(1000)
        }
        expect(s.Video.onlineInfo().smoothness.state.fps).toBe(25)
        s.Player.close()
        expect(s.reports.at(-1).diagnostics.vidaa).toMatchObject({
            mode:'fixed', buffer:engine === 'hls', recovery:engine === 'hls',
            smoothness:{fps:25, source:'quality', dropped:0}
        })
        expect(s.document.removeEventListener).toHaveBeenCalledWith('visibilitychange',expect.any(Function))
        expect(vi.getTimerCount()).toBe(0)
    })
})

describe('TorrServer audio source transitions with real Player and Video', ()=>{
    function playing(options={}){
        const s=setup({gst:true,...options})
        const data={torrent_hash:'fixture',url:'http://test.invalid/gst/fixture/master.m3u8?index=0&audio=0'}
        s.Player.play(data)
        s.Video.video().duration=1000
        s.Video.video().currentTime=431
        s.Video.video().emit('playing')
        s.gstRequests[0].success({tracks:[0,1,2].map(i=>({type:'audio',codec:'AAC',lang:'en',title:String(i)}))})
        return s
    }
    it.each(['native','hls'])('keeps the PiP video and position when changing audio: %s',engine=>{
        const s=playing({engine}),video=s.Video.video()
        s.document.pictureInPictureElement=video
        s.gstTracks[1].enabled=true
        expect(s.Video.video()).toBe(video)
        expect(s.videos).toHaveLength(1)
        expect(s.document.exitPictureInPicture).not.toHaveBeenCalled()
        video.currentTime=0;video.emit('loadeddata')
        expect(video.currentTime).toBe(431)
        s.Player.close()
        expect(s.document.exitPictureInPicture).toHaveBeenCalledTimes(1)
    })
    it.each(['native','hls'])('does not autoplay a paused source or pause an ordinary seek: %s',engine=>{
        const s=playing({engine}),video=s.Video.video()
        s.Video.pause();video.play.mockClear()
        s.gstTracks[1].enabled=true
        video.currentTime=0;video.emit('loadeddata')
        expect(video.currentTime).toBe(431)
        expect(video.paused).toBe(true)
        expect(video.play).not.toHaveBeenCalled()
        s.Video.playpause()
        expect(video.paused).toBe(false)
        s.Video.to(450)
        expect(video.currentTime).toBe(450)
        expect(video.paused).toBe(false)
    })
    it('keeps the original target across rapid selections and invalidates the old seek',()=>{
        const s=playing(),video=s.Video.video()
        s.gstTracks[1].enabled=true
        video.currentTime=0
        s.gstTracks[2].enabled=true
        video.emit('loadeddata')
        expect(video.currentTime).toBe(431)
        expect(video.src).toContain('audio=2')
    })
    it('does not seek or restart a closed player from a late loadeddata',()=>{
        const s=playing(),video=s.Video.video()
        s.gstTracks[1].enabled=true
        s.Player.close();video.currentTime=0;video.play.mockClear()
        video.emit('loadeddata')
        expect(video.currentTime).toBe(0)
        expect(video.play).not.toHaveBeenCalled()
    })
    it('ignores a probe result from the previous episode',()=>{
        const s=setup({gst:true})
        s.Player.play({torrent_hash:'fixture',url:'http://test.invalid/gst/fixture/master.m3u8?index=0'})
        const old=s.gstRequests[0]
        s.Player.play({url:'http://test.invalid/movie.mp4'})
        old.success({tracks:[{type:'audio'},{type:'audio'}]})
        expect(s.gstTracks).toBeUndefined()
    })
    it('preserves an explicitly disabled subtitle despite subtitles_start',()=>{
        const s=playing(),video=s.Video.video()
        video.textTracks=[{index:0,mode:'disabled',selected:false}]
        s.settings.subtitles_start=true
        s.subtitlesRoot.hasClass.mockReturnValue(true)
        s.gstTracks[1].enabled=true
        video.emit('loadeddata')
        expect(video.textTracks[0].mode).toBe('disabled')
        expect(video.textTracks[0].selected).toBe(false)
    })
    it('preserves the selected subtitle and its native bindings',()=>{
        const s=playing(),video=s.Video.video()
        video.textTracks=[{index:0,mode:'disabled'},{index:1,mode:'showing',selected:true}]
        const listeners=video.addEventListener.mock.calls.length
        s.gstTracks[1].enabled=true
        video.textTracks[1].mode='disabled';video.emit('loadeddata')
        expect(video.textTracks[1].mode).toBe('showing')
        expect(video.addEventListener).toHaveBeenCalledTimes(listeners)
    })
    it('accepts a user pause while the replacement is loading',()=>{
        const s=playing(),video=s.Video.video()
        s.gstTracks[1].enabled=true;s.Video.pause();video.emit('loadeddata')
        expect(video.paused).toBe(true)
    })
    it('accepts a user play command while a paused replacement is loading',()=>{
        const s=playing(),video=s.Video.video()
        s.Video.pause();s.gstTracks[1].enabled=true
        s.Video.play('toggle');video.emit('loadeddata')
        expect(video.paused).toBe(false)
    })
    it('cancels a pending seek after a fatal source error',()=>{
        const s=playing(),video=s.Video.video()
        s.gstTracks[1].enabled=true
        s.Video.listener.send('error',{fatal:true,error:'fixture'})
        video.currentTime=0;video.emit('loadeddata')
        expect(video.currentTime).toBe(0)
    })
    it.each(['tizen','orsay'])('does not replace the native wrapper audio path: %s',platform=>{
        const Player={listener:Subscribe()},silent=vi.fn()
        const module=loadModule('../src/interaction/player/gst_audio.js',{}, {
            Player,Video:{listener:Subscribe()},Reguest:class {clear(){} silent=silent},
            Torserver:{url:()=> 'http://test.invalid'},
            Platform:{is:name=>name===platform},Storage:{field:()=>platform}
        })
        module.init()
        Player.listener.send('start',{torrent_hash:'fixture',url:'http://test.invalid/gst/hash/master.m3u8?index=0'})
        expect(silent).not.toHaveBeenCalled()
        expect(module.isActive()).toBe(false)
    })
})

describe('PiP episode transitions', ()=>{
    it('starts a deferred HLS manifest after the synchronous PiP transition token is released',()=>{
        const s=setup({engine:'hls',deferredHls:true})
        s.start();const video=s.Video.video()
        s.hls.createProgram.mock.calls[0][3].play()
        s.document.pictureInPictureElement=video
        s.next();video.play.mockClear()
        s.hls.createProgram.mock.calls[1][3].play()
        expect(video.play).toHaveBeenCalledTimes(1)
        expect(s.Video.video()).toBe(video)
    })
    it('ignores an old HLS manifest callback after closing or replacing its source',()=>{
        const s=setup({engine:'hls',deferredHls:true})
        s.start();const video=s.Video.video(),old=s.hls.createProgram.mock.calls[0][3]
        s.next();video.play.mockClear();old.play()
        expect(video.play).not.toHaveBeenCalled()
        const current=s.hls.createProgram.mock.calls[1][3]
        s.Player.close();const latest=s.Video.video();latest.play.mockClear();current.play()
        expect(latest.play).not.toHaveBeenCalled()
    })
    it.each(['native', 'hls', 'dash'])('retains video/DOM and rebuilds only the stream engine: %s', engine=>{
        const s = setup({engine})
        s.start()
        const video = s.Video.video(), bindings = video.addEventListener.mock.calls.length
        s.document.pictureInPictureElement = video
        s.hls.destroy.mockClear(); s.dash.destroy.mockClear()
        s.next()
        expect(s.Video.video()).toBe(video)
        expect(s.videos).toHaveLength(1)
        expect(video.src).toContain('/two.')
        expect(video.addEventListener).toHaveBeenCalledTimes(bindings)
        expect(s.root.attached).toBe(true)
        expect(s.body.append).toHaveBeenCalledTimes(1)
        expect(s.document.exitPictureInPicture).not.toHaveBeenCalled()
        if(engine === 'hls') expect(s.hls.createProgram).toHaveBeenCalledTimes(2)
        if(engine === 'dash') expect(s.dash.create).toHaveBeenCalledTimes(2)
        expect(s.hls.destroy).toHaveBeenCalledTimes(1)
        expect(s.dash.destroy).toHaveBeenCalledTimes(engine === 'native' ? 2 : 1)
        s.Player.close()
        expect(s.document.exitPictureInPicture).toHaveBeenCalledTimes(1)
        expect(s.root.attached).toBe(false)
        expect(s.display.children).toHaveLength(0)
    })

    it('keeps ordinary playback on a new video element when PiP is inactive', ()=>{
        const s = setup()
        s.start(); s.next()
        expect(s.videos).toHaveLength(2)
        expect(s.videos[0].removeAttribute).toHaveBeenCalledWith('src')
        expect(s.root.attached).toBe(true)
        expect(s.body.append).toHaveBeenCalledTimes(2)
    })

    it('preserves normalization for the retained video and releases it on close', ()=>{
        const s = setup({normalization: true})
        s.start(); s.document.pictureInPictureElement = s.Video.video(); s.next()
        expect(s.normalizationInstances).toHaveLength(1)
        expect(s.normalizationInstances[0].attach).toHaveBeenCalledTimes(1)
        expect(s.normalizationInstances[0].destroy).not.toHaveBeenCalled()
        s.Player.close()
        expect(s.normalizationInstances[0].destroy).toHaveBeenCalledTimes(1)
    })

    it('cleans the retained video when a plugin aborts the next episode', ()=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        const abort = event=>event.abort()
        s.Player.listener.follow('create', abort)
        s.next()
        expect(s.document.exitPictureInPicture).toHaveBeenCalledTimes(1)
        expect(s.root.attached).toBe(false)
        expect(s.display.children).toHaveLength(0)
        expect(s.reports.at(-1).outcome).toBe('closed')
        s.Player.listener.remove('create', abort)
        s.Player.play({url: 'https://test.invalid/retry.mp4'})
        expect(s.videos).toHaveLength(2)
    })

    it.each(['external', 'destroy'])('cleans a deferred transition on %s and ignores its late callback', event=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        let continueLaunch
        s.Preroll.show = (data, callback)=>{continueLaunch = callback}
        s.next()
        expect(s.document.exitPictureInPicture).not.toHaveBeenCalled()
        expect(s.root.attached).toBe(true)
        s.Player.listener.send(event, {})
        continueLaunch()
        expect(s.document.exitPictureInPicture).toHaveBeenCalledTimes(1)
        expect(s.videos).toHaveLength(1)
        expect(s.display.children).toHaveLength(0)
        expect(s.root.attached).toBe(false)
    })

    it('cleans the retained video when the next episode uses an external player', ()=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        s.Platform.macOS = ()=>true
        s.settings.player = 'infuse'
        s.next()
        expect(s.globals.window.location.assign).toHaveBeenCalledWith('infuse://play')
        expect(s.document.exitPictureInPicture).toHaveBeenCalledTimes(1)
        expect(s.root.attached).toBe(false)
        expect(s.reports.at(-1).outcome).toBe('external')
    })

    it('ignores a delayed episode callback after the user closes the player', ()=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        let continueLaunch
        s.Preroll.show = (data, callback)=>{continueLaunch = callback}
        s.next(); s.Player.close(); continueLaunch()
        expect(s.videos).toHaveLength(1)
        expect(s.root.attached).toBe(false)
        expect(s.document.exitPictureInPicture).toHaveBeenCalledTimes(1)
    })

    it('retains the same video through repeated episode changes without duplicate handlers', ()=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        const bindings = s.Video.video().addEventListener.mock.calls.length
        s.next(); s.next(); s.next()
        expect(s.videos).toHaveLength(1)
        expect(s.Video.video().addEventListener).toHaveBeenCalledTimes(bindings)
        expect(s.body.append).toHaveBeenCalledTimes(1)
        expect(s.document.exitPictureInPicture).not.toHaveBeenCalled()
    })

    it('retains PiP after a playlist resolver supplies the next episode URL', ()=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        const resolved = s.second.url
        s.second.url = callback=>{s.second.url = resolved;callback()}
        s.next()
        expect(s.videos).toHaveLength(1)
        expect(s.Video.video().src).toBe(resolved)
        expect(s.document.exitPictureInPicture).not.toHaveBeenCalled()
    })

    it('cleans a retained transition after a synchronous stream initialization failure', ()=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        let continueLaunch
        s.Preroll.show = (data, callback)=>{continueLaunch = callback}
        s.next()
        s.Video.url = ()=>{throw new Error('Engine init failed')}
        expect(()=>continueLaunch()).toThrow('Engine init failed')
        expect(s.document.exitPictureInPicture).toHaveBeenCalledTimes(1)
        expect(s.root.attached).toBe(false)
        expect(s.reports.at(-1).outcome).toBe('closed')
    })

    it.each(['close', 'external'])('does not resurrect video after reentrant %s during start', action=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        s.Player.listener.follow('start', ()=>{
            if(action === 'close') s.Player.close()
            else s.Player.listener.send('external', {})
        })
        s.next()
        expect(s.videos).toHaveLength(1)
        expect(s.display.children).toHaveLength(0)
        expect(s.root.attached).toBe(false)
        expect(s.Player.opened()).toBe(false)
    })

    it('does not resurrect video after a plugin closes the player during create', ()=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        s.Player.listener.follow('create', ()=>s.Player.close())
        s.next()
        expect(s.videos).toHaveLength(1)
        expect(s.root.attached).toBe(false)
        expect(s.Player.opened()).toBe(false)
    })

    it.each(['quality', 'plugin'])('releases retained native video if %s changes the effective URL to Tube', source=>{
        const s = setup({normalization: true})
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        if(source === 'quality'){
            s.settings.video_quality_default = 1080
            s.second.quality = {'480p': s.second.url, '1080p': 'https://youtube.com/watch?v=test'}
        }
        else s.Player.listener.follow('start', data=>{data.url = 'https://youtube.com/watch?v=test'})
        s.next()
        expect(s.document.exitPictureInPicture).toHaveBeenCalledTimes(1)
        expect(s.display.children).toHaveLength(1)
        expect(s.normalizationInstances[0].destroy).toHaveBeenCalledTimes(1)
        expect(s.root.attached).toBe(true)
        expect(s.Video.video()).not.toBe(s.videos[0])
    })

    it('does not overwrite or destroy a replacement launch from an engine listener', ()=>{
        const s = setup({normalization: true})
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        let replaced = false
        s.Video.listener.follow('astronaut:engine', ()=>{
            if(replaced) return
            replaced = true
            s.Player.play({url: 'https://test.invalid/replacement.mp4', title: 'Replacement'})
        })
        s.next()
        expect(s.Video.video().src).toBe('https://test.invalid/replacement.mp4')
        expect(s.Video.video().paused).toBe(false)
        expect(s.Player.playdata().title).toBe('Replacement')
        expect(s.Player.opened()).toBe(true)
        expect(s.root.attached).toBe(true)
        expect(s.display.children).toHaveLength(1)
        expect(s.normalizationInstances[0].destroy).toHaveBeenCalledTimes(1)
        expect(s.normalizationInstances[1].attach).toHaveBeenCalledTimes(1)
    })

    it('cleans malformed effective URLs without leaving retained PiP or normalization', ()=>{
        const s = setup({normalization: true})
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        s.Player.listener.follow('start', data=>{data.url = null})
        const error = vi.spyOn(console, 'error').mockImplementation(()=>{})
        try{
            s.next()
            expect(error).toHaveBeenCalled()
            expect(s.document.exitPictureInPicture).toHaveBeenCalledTimes(1)
            expect(s.root.attached).toBe(false)
            expect(s.normalizationInstances[0].destroy).toHaveBeenCalledTimes(1)
        }
        finally{error.mockRestore()}
    })

    it('does not continue loading after the player is closed by an engine listener', ()=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        s.Video.listener.follow('astronaut:engine', ()=>s.Player.close())
        s.next()
        expect(s.root.attached).toBe(false)
        expect(s.display.children).toHaveLength(0)
        expect(s.Video.video().paused).toBe(true)
        expect(s.Player.opened()).toBe(false)
    })

    it.each(['load', 'play'])('does not resume playback after close from the %s command listener', action=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        s.Video.listener.follow('astronaut:command', data=>{
            if(data.action === action) s.Player.close()
        })
        s.next()
        expect(s.root.attached).toBe(false)
        expect(s.display.children).toHaveLength(0)
        expect(s.Video.video().paused).toBe(true)
        expect(s.Player.opened()).toBe(false)
    })

    it.each(['load', 'play'])('does not overwrite replacement playback from the %s command listener', action=>{
        const s = setup({normalization: true})
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        let replaced = false
        s.Video.listener.follow('astronaut:command', data=>{
            if(replaced || data.action !== action) return
            replaced = true
            s.Player.play({url: 'https://test.invalid/replacement.mp4', title: 'Replacement'})
        })
        s.next()
        expect(s.Video.video().src).toBe('https://test.invalid/replacement.mp4')
        expect(s.Video.video().paused).toBe(false)
        expect(s.Player.playdata().title).toBe('Replacement')
        expect(s.root.attached).toBe(true)
        expect(s.display.children).toHaveLength(1)
        expect(s.normalizationInstances[0].destroy).toHaveBeenCalledTimes(1)
    })

    it('starts separate metric attempts and cancels the old frame observer when reusing video', ()=>{
        const s = setup()
        s.start(); vi.advanceTimersByTime(1000)
        s.document.pictureInPictureElement = s.Video.video(); s.next()
        s.Video.video().emit('playing')
        const closed = s.reports.find(report=>report.outcome === 'closed')
        const playing = s.reports.filter(report=>report.outcome === 'playing').at(-1)
        expect(closed).toBeTruthy()
        expect(playing.attempt_id).not.toBe(closed.attempt_id)
        expect(playing.diagnostics.recent_samples[0].at_ms).toBe(0)
        expect(s.Video.video().cancelVideoFrameCallback).toHaveBeenCalledTimes(1)
        expect(s.Video.video().requestVideoFrameCallback).toHaveBeenCalledTimes(2)
    })

    it('does not keep PiP for a tube-plugin source', ()=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        s.second.url = 'https://youtube.com/watch?v=test'
        s.next()
        expect(s.document.exitPictureInPicture).toHaveBeenCalledTimes(1)
        expect(s.display.empty).toHaveBeenCalledTimes(1)
    })

    it('handles a browser rejection when closing PiP', async()=>{
        const s = setup()
        s.start(); s.document.pictureInPictureElement = s.Video.video()
        s.document.exitPictureInPicture.mockRejectedValueOnce(new Error('Already closed'))
        s.Player.close()
        await Promise.resolve()
        expect(s.display.children).toHaveLength(0)
        expect(s.root.attached).toBe(false)
    })
})

describe('screensaver restore guards', ()=>{
    function suspended(){
        const s = setup({engine: 'hls'})
        s.start()
        const video = s.Video.video()
        video.currentTime = 42
        s.Video.pause()
        expect(s.Video.suspend()).toBe(true)
        s.Video.resume()
        return {s, video}
    }

    it('does not pause a replacement source from an old restore timeout', ()=>{
        const {s} = suspended()
        s.Video.destroy()
        s.Video.url('https://test.invalid/replacement.m3u8')
        const replacement = s.Video.video()
        replacement.play.mockClear()
        vi.advanceTimersByTime(20000)
        expect(replacement.pause).not.toHaveBeenCalled()
    })

    it('does not clobber manual play while a suspended source restores', ()=>{
        const {s, video} = suspended()
        s.Video.play('toggle')
        video.emit('seeked')
        expect(video.paused).toBe(false)
        expect(video.pause).toHaveBeenCalledTimes(1)
    })

    it('restores the ordinary suspended source to paused state', ()=>{
        const {video} = suspended()
        video.paused = false
        video.emit('seeked')
        expect(video.paused).toBe(true)
    })
})

// Аудит 2027-01 ч.2 №9 (план 2.6): videosize слать только при изменении размеров, а не каждый timeupdate-тик
describe('videosize broadcast on timeupdate ticks', ()=>{
    it('sends videosize once per size change, not once per tick', ()=>{
        const s = setup()
        s.start()
        const sizes = []
        s.Video.listener.follow('videosize', e=>sizes.push(e))
        const video = s.Video.video()
        video.videoWidth = 1280; video.videoHeight = 720
        video.emit('timeupdate')
        video.emit('timeupdate')
        expect(sizes).toEqual([{width:1280,height:720}])
        video.videoWidth = 1920; video.videoHeight = 1080
        video.emit('timeupdate')
        expect(sizes).toHaveLength(2)
        expect(sizes[1]).toEqual({width:1920,height:1080})
    })
})
