import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import {sample,detectIssue} from '../src/utils/playback_observer'

const url='https://cdn.invalid/movie.m3u8?secret=private'
function setup({enabled=true,ua='Hisense VIDAA',mode='priority',buffer=true,recovery=false,data={},tv=false,engine='auto'}={}){
    const window={LampaRuntimeConfig:{vidaa4kEnabled:enabled,vidaaBufferEnabled:buffer,vidaaRecoveryEnabled:recovery}}
    const CustomConfig=loadBrowserModule('src/custom/config.js',{window,navigator:{userAgent:ua}})
    const document={createElement:()=>({set href(value){this.host=new URL(value).host}})}
    const Storage={get:()=>engine,field:key=>({video_quality_default:1080,vidaa_quality:mode,player_hls_method:'hlsjs'})[key]}
    const events={}
    const video={currentTime:42,duration:120,readyState:2,paused:false,videoWidth:3840,videoHeight:2160,
        buffered:{length:0},canPlayType:()=> 'probably',addEventListener:(k,fn)=>events[k]=fn, removeEventListener:k=>delete events[k]}
    let instance
    class Hls {
        static Events={ERROR:'error',MANIFEST_PARSED:'parsed',MANIFEST_LOADED:'loaded',MEDIA_ATTACHED:'attached',FRAG_LOADED:'fragment',
            LEVEL_SWITCHED:'switch',SUBTITLE_TRACKS_UPDATED:'tracks',CUES_PARSED:'cues'}
        static ErrorTypes={NETWORK_ERROR:'network',MEDIA_ERROR:'media'}
        static ErrorDetails={MANIFEST_LOAD_ERROR:'manifestLoadError',MANIFEST_LOAD_TIMEOUT:'manifestLoadTimeOut',MANIFEST_PARSING_ERROR:'manifestParsingError',MANIFEST_INCOMPATIBLE_CODECS_ERROR:'manifestIncompatibleCodecsError'}
        static isSupported=()=>true
        constructor(config){
            instance=this
            this.config=config
            this.handlers={}
            this.levels=[1080,2160,4320].map(height=>({height,url:[height+'.m3u8']}))
            this.audioTracks=[]
            this.subtitleTracks=[]
            this.manualLevel=-1
            this.audioTrack=1
            this.subtitleTrack=2
        }
        set currentLevel(level){this.manualLevel=level}
        get currentLevel(){return this.manualLevel<0 ? 0 : this.manualLevel}
        on(k,fn){(this.handlers[k] ||= []).push([fn,fn])}
        once(k,fn){const wrap=(...args)=>{this.off(k,fn);fn(...args)};(this.handlers[k] ||= []).push([wrap,fn])}
        off(k,fn){const rest=(this.handlers[k] || []).filter(e=>fn && e[1]!==fn); if(rest.length) this.handlers[k]=rest; else delete this.handlers[k]}
        emit(k,e){(this.handlers[k] || []).slice().forEach(([fn])=>fn(k,e))}
        attachMedia(v){this.media=v}
        detachMedia(){this.media=null;this.audioTrack=this.subtitleTrack=-1}
        startLoad=vi.fn()
        stopLoad=vi.fn()
        loadSource=vi.fn()
        recoverMediaError=vi.fn()
        destroy=vi.fn()
    }
    const deps={CustomConfig,Storage,document,Hls,sample,detectIssue,Utils:{hash:value=>value,secondsToTimeHuman:v=>v + 's'},
        Lang:{translate:key=>key},Info:{set:vi.fn()},
        Platform:{chromeVersion:()=>100,is:()=>false},setInterval,clearInterval,setTimeout,clearTimeout,Date}
    const Vidaa=loadBrowserModule('src/interaction/player/video/vidaa.js',deps)
    const stream=loadBrowserModule('src/interaction/player/video/hls.js',{...deps,Vidaa})
    const choice=stream.shouldUseProgram(video,data,url,tv)
    const callbacks={play:vi.fn(),current:vi.fn(()=>true),busy:vi.fn(()=>false),reattach:vi.fn(),error:vi.fn(),load:vi.fn(),levels:vi.fn(),diagnostic:vi.fn()}
    if(choice.use_program) stream.createProgram(url,video,data,callbacks,choice.options)
    else stream.createParser(url,data,callbacks,choice.options)
    return {stream,choice,video,document,callbacks,hls:instance,events,Vidaa,Info:deps.Info}
}

// Standalone monitor on a fresh instance: setup() already owns the stream-bound monitor and the single 'playing' listener.
function monitorFixture(){
    const {stream,Vidaa,video,events}=setup({recovery:true})
    stream.destroy()
    const hls={levels:[],media:video,audioTrack:-1,subtitleTrack:-1,
        stopLoad:vi.fn(),startLoad:vi.fn(),loadSource:vi.fn(),detachMedia:vi.fn(),attachMedia(v){this.media=v},
        on:vi.fn(),once:vi.fn(),off:vi.fn()}
    const callbacks={current:vi.fn(()=>true),busy:vi.fn(()=>false),reattach:vi.fn(),error:vi.fn(),diagnostic:vi.fn(),play:vi.fn()}
    return {monitor:Vidaa.monitor(hls,video,url,callbacks),hls,callbacks,events}
}

beforeEach(()=>vi.useFakeTimers())
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers()})

describe('VIDAA HLS profile',()=>{
    it.each([{enabled:false},{enabled:'true'},{ua:'Chrome'},{ua:'Android Hisense Google TV'},{tv:true},{data:{torrent_hash:'fixture'}},
        {data:{live:true}},{data:{iptv:true}},{data:{trailer:true}}])('keeps existing defaults for %j',options=>{
        const {choice,hls}=setup({...options,recovery:true})
        expect(choice.options).toBeNull()
        expect(hls.config.maxBufferLength).toBeUndefined()
        expect(hls.config.autoStartLoad).toBeUndefined()
        hls.emit('parsed')
        expect(hls.startLevel).toBe(0)
        expect(hls.manualLevel).toBe(-1)
        expect(vi.getTimerCount()).toBe(0)
    })
    it('vanilla follows the panel quality label but shows AUTO while ABR is free',()=>{
        const {hls,callbacks}=setup({enabled:false})
        hls.emit('switch',{level:0})
        expect(callbacks.levels).toHaveBeenCalledOnce()
        expect(callbacks.levels.mock.calls[0][1]).toBe('AUTO')
        expect(callbacks.levels.mock.calls[0][0][0].selected).toBe(true)
        const active=setup()
        active.hls.emit('switch',{level:1})
        expect(active.callbacks.levels).not.toHaveBeenCalled()
    })
    it('starts at 2160p without locking ABR and remembers only manual selections',()=>{
        const {hls,stream}=setup()
        hls.emit('parsed')
        expect(hls.config).toMatchObject({backBufferLength:15,maxBufferLength:40,maxMaxBufferLength:60,maxBufferSize:104857600})
        expect(hls.startLevel).toBe(1)
        expect(hls.autoLevelCapping).toBe(1)
        hls.levels[1].bitrate=40000000
        hls.emit('switch',{level:1})
        expect(hls.config.maxBufferLength).toBe(20)
        expect(hls.startLoad).toHaveBeenCalledWith(-1)
        expect(stream.currentLevel()).toBe(-1)
        const {levels,current}=stream.buildLevels()
        expect(current).toBe('AUTO')
        levels[1].enabled=true
        expect(stream.currentLevel()).toBe(0)
        levels[0].enabled=true
        expect(hls.manualLevel).toBe(-1)
        expect(stream.currentLevel()).toBe(-1)
    })
    it('leaves automatic start selection and stock buffer alone when requested',()=>{
        const {hls}=setup({mode:'auto',buffer:false})
        hls.emit('parsed')
        expect(hls.startLevel).toBeUndefined()
        expect(hls.config.maxBufferLength).toBeUndefined()
        expect(hls.manualLevel).toBe(-1)
    })
    it('fixed mode selects 4K below 8K and leaves manual quality available',()=>{
        const {hls,stream}=setup({mode:'fixed'})
        hls.emit('parsed')
        expect(hls.loadLevel).toBe(1)
        expect(stream.buildLevels().levels).toHaveLength(3)
    })
    it('keeps native master adaptive and honours plugin engine overrides',()=>{
        const {hls,callbacks,choice}=setup({data:{hls_type:'native'},engine:'hlsjs'})
        expect(choice.options.key).toBe('')
        hls.emit('loaded')
        expect(callbacks.load).toHaveBeenCalledWith(url)
        expect(callbacks.levels.mock.calls[0][1]).toBe('AUTO')
        const fixed=setup({engine:'native',mode:'fixed'})
        fixed.hls.emit('loaded')
        expect(fixed.callbacks.load).toHaveBeenCalledWith('2160.m3u8')
        expect(fixed.choice.options.key).toBe('vidaa_engine_cdn.invalid')
    })
    it('separates download speed from segment bitrate and ignores audio, init and stale events',()=>{
        const {hls,callbacks,stream}=setup()
        const stats={loaded:3000000,loading:{start:0,end:500}}
        hls.emit('fragment',{frag:{type:'main',duration:4,stats,url}})
        expect(stream.fragment()).toEqual({kind:'fragment_loaded',bytes:3000000,duration_ms:500,bitrate_bps:6000000,throughput_bps:48000000})
        hls.emit('fragment',{frag:{type:'audio',stats}})
        hls.emit('fragment',{frag:{sn:'initSegment',stats}})
        stream.destroy()
        hls.emit('fragment',{frag:{stats}})
        expect(callbacks.diagnostic).toHaveBeenCalledOnce()
        expect(stream.fragment()).toBeNull()
    })
    it('tolerates fragment and level-switch events without payloads',()=>{
        const {hls,stream}=setup()
        expect(()=>hls.emit('fragment',{frag:null})).not.toThrow()
        expect(()=>hls.emit('fragment',undefined)).not.toThrow()
        expect(()=>hls.emit('fragment',{stats:{loaded:1}})).not.toThrow()
        expect(()=>hls.emit('switch',undefined)).not.toThrow()
        expect(stream.fragment()).toBeNull()
    })
    it('treats a real zero loaded as zero instead of missing',()=>{
        const {hls,stream}=setup()
        hls.emit('fragment',{frag:{type:'main',duration:2,stats:{loaded:0,total:5000,loading:{start:0,end:100}}}})
        expect(stream.fragment().bytes).toBe(0)
    })
    it('picks the lowest valid level when nothing fits under the cap',()=>{
        const {Vidaa}=setup()
        expect(Vidaa.chooseLevel([null,{height:4320,width:7680},{height:4320,width:3840}])).toBe(2)
        expect(Vidaa.chooseLevel([null,{height:1080,width:1920},{height:4320,width:7680}])).toBe(1)
        expect(Vidaa.chooseLevel([null,{}])).toBe(-1)
        expect(()=>Vidaa.chooseLevel([null])).not.toThrow()
        const {hls}=setup()
        hls.levels=[{height:4320,width:7680},{height:4320,width:3840}]
        hls.emit('parsed')
        expect(hls.startLevel).toBe(1)
        expect(hls.autoLevelCapping).toBe(1)
        const fixed=setup({mode:'fixed'})
        fixed.hls.levels=[{height:4320,width:7680},{height:4320,width:3840}]
        fixed.hls.emit('parsed')
        expect(fixed.hls.loadLevel).toBe(1)
    })
    it('keeps the stock bitrate source and baseline diagnostic forms without a profile',()=>{
        const {hls,stream,callbacks,Info}=setup({enabled:false})
        hls.streamController={fragLastKbps:2500,fragPlaying:{baseurl:'x',stats:{total:1000000}}}
        hls.emit('fragment',{stats:{trequest:1000,tload:1500,loaded:3000000}})
        hls.emit('fragment',{stats:{}})
        hls.emit('switch',{level:1})
        expect(stream.fragment()).toBeNull()
        expect(callbacks.diagnostic).toHaveBeenNthCalledWith(1,{kind:'fragment_loaded',duration_ms:500,bytes:3000000})
        expect(callbacks.diagnostic).toHaveBeenNthCalledWith(2,{kind:'fragment_loaded',duration_ms:0,bytes:0})
        expect(callbacks.diagnostic).toHaveBeenNthCalledWith(3,{kind:'level_switched',level:1})
        expect(hls.config.maxBufferLength).toBeUndefined()
        stream.bitrate(10)
        expect(Info.set).toHaveBeenCalledWith('bitrate','title_channel 2.50 speed_mb &nbsp;•&nbsp; torrent_item_bitrate ~0.80 speed_mb &nbsp;•&nbsp; title_buffer 10s')
        const active=setup()
        active.hls.emit('fragment',{frag:{type:'main',duration:4,stats:{loaded:3000000,loading:{start:0,end:500}}}})
        active.hls.emit('fragment',{frag:{type:'audio',stats:{loaded:1,loading:{start:0,end:1}}}})
        active.hls.emit('switch',{level:1})
        active.stream.bitrate(120)
        expect(active.Info.set).toHaveBeenCalledWith('bitrate',expect.stringContaining('title_channel 48.00 speed_mb'))
        expect(active.callbacks.diagnostic).toHaveBeenCalledWith({kind:'fragment_loaded',bytes:3000000,duration_ms:500,bitrate_bps:6000000,throughput_bps:48000000})
        expect(active.callbacks.diagnostic).toHaveBeenCalledWith({kind:'level_switched',level:1})
        expect(active.callbacks.diagnostic).not.toHaveBeenCalledWith(expect.objectContaining({kind:'fragment_loaded',bytes:1}))
    })
})

describe('bounded recovery',()=>{
    it('leaves a fatal playlist-parse error to the delimiter fallback, not to a monitor retry',()=>{
        const {hls,callbacks}=setup({recovery:true})
        hls.emit('error',{type:'network',details:'manifestParsingError',fatal:true,reason:'no EXTM3U delimiter'})
        vi.advanceTimersByTime(1)
        expect(hls.startLoad).not.toHaveBeenCalled()
        expect(hls.loadSource).toHaveBeenCalledOnce()
        expect(callbacks.diagnostic).not.toHaveBeenCalledWith({kind:'recovery',reason:'network'})
        expect(callbacks.load).toHaveBeenCalledWith(url)
        expect(callbacks.error).not.toHaveBeenCalled()
    })
    it('fails a fatal incompatible-codecs error straight through, without a decoder reattach',()=>{
        const {hls,callbacks}=setup({recovery:true})
        hls.emit('error',{type:'media',details:'manifestIncompatibleCodecsError',fatal:true})
        vi.advanceTimersByTime(1)
        expect(callbacks.reattach).not.toHaveBeenCalled()
        expect(hls.stopLoad).not.toHaveBeenCalled()
        expect(hls.startLoad).not.toHaveBeenCalled()
        expect(callbacks.error).toHaveBeenCalledWith('details [manifestIncompatibleCodecsError] fatal [true]',true)
    })
    it('retries the manifest once, even before first playback',()=>{
        const {hls,video,callbacks}=setup({recovery:true})
        video.currentTime=0
        video.paused=true
        const failure={type:'network',details:'manifestLoadError',fatal:true}
        hls.emit('error',failure)
        vi.advanceTimersByTime(1)
        expect(hls.loadSource).toHaveBeenCalledTimes(2)
        hls.emit('error',failure)
        vi.advanceTimersByTime(16000)
        expect(callbacks.error).toHaveBeenCalledOnce()
    })
    it('requires sustained starvation, then restarts once at current time',()=>{
        const {hls,events,stream}=setup({recovery:true})
        vi.advanceTimersByTime(6000)
        expect(hls.startLoad).not.toHaveBeenCalled()
        vi.advanceTimersByTime(1100)
        expect(hls.startLoad).toHaveBeenCalledWith(42)
        events.playing()
        vi.advanceTimersByTime(20000)
        expect(hls.startLoad).toHaveBeenCalledOnce()
        stream.destroy()
        expect(vi.getTimerCount()).toBe(0)
    })
    it.each(['paused','seeking','ended','rewind','hidden','pip','live','stale'])('ignores %s',kind=>{
        const {hls,video,document,callbacks}=setup({recovery:true})
        if(kind==='hidden') document.hidden=true
        else if(kind==='pip') document.pictureInPictureElement=video
        else if(kind==='live') hls.levels[0].details={live:true}
        else if(kind==='stale') callbacks.current.mockReturnValue(false)
        else video[kind]=true
        vi.advanceTimersByTime(16000)
        expect(hls.stopLoad).not.toHaveBeenCalled()
    })
    it('restores position and tracks after decoder failure without overriding pause',()=>{
        const {hls,stream,callbacks,video}=setup({recovery:true})
        hls.emit('error',{type:'media',details:'decode',fatal:true})
        vi.advanceTimersByTime(1)
        expect(callbacks.reattach).toHaveBeenCalledOnce()
        stream.pauseRecovery()
        video.paused=true
        hls.emit('attached')
        expect(hls.startLoad).toHaveBeenCalledWith(42)
        expect([hls.audioTrack,hls.subtitleTrack]).toEqual([1,2])
        vi.advanceTimersByTime(16000)
        expect(callbacks.play).not.toHaveBeenCalled()
        expect(callbacks.error).not.toHaveBeenCalled()
    })
    it('does not swallow a fatal failure when a retry becomes impossible',()=>{
        const {hls,document,callbacks}=setup({recovery:true})
        hls.emit('error',{type:'network',details:'manifestLoadError',fatal:true})
        document.hidden=true
        vi.advanceTimersByTime(16000)
        expect(callbacks.error).toHaveBeenCalledOnce()
        expect(hls.loadSource).toHaveBeenCalledOnce()
    })
    it('escalates a fatal error of another kind arriving during a pending recovery',()=>{
        const {hls,stream,callbacks}=setup({recovery:true})
        hls.emit('error',{type:'media',details:'decode',fatal:true})
        hls.emit('error',{type:'network',details:'frag',fatal:true})
        expect(callbacks.error).toHaveBeenCalledWith('HLS recovery failed',true)
        expect(callbacks.error).toHaveBeenCalledOnce()
        vi.advanceTimersByTime(16000)
        expect(callbacks.reattach).not.toHaveBeenCalled()
        expect(hls.stopLoad).not.toHaveBeenCalled()
        expect(vi.getTimerCount()).toBe(0)
        expect(stream.fragment()).toBeNull()
    })
    it('escalates a fatal error replacing a pending non-fatal recovery',()=>{
        const {monitor,hls,callbacks}=monitorFixture()
        expect(monitor.recover('network',false)).toBe(true)
        expect(monitor.recover('network',true)).toBe(true)
        expect(callbacks.error).toHaveBeenCalledWith('HLS recovery failed',true)
        expect(callbacks.error).toHaveBeenCalledOnce()
        vi.advanceTimersByTime(16000)
        expect(hls.startLoad).not.toHaveBeenCalled()
        expect(hls.stopLoad).not.toHaveBeenCalled()
        expect(vi.getTimerCount()).toBe(0)
    })
    it('deduplicates a repeated identical fatal while its recovery is pending',()=>{
        const {monitor,hls,callbacks}=monitorFixture()
        expect(monitor.recover('network',true)).toBe(true)
        expect(monitor.recover('network',true)).toBe(true)
        expect(callbacks.error).not.toHaveBeenCalled()
        vi.advanceTimersByTime(1)
        expect(hls.startLoad).toHaveBeenCalledWith(42)
        monitor.destroy()
        expect(vi.getTimerCount()).toBe(0)
    })
    it('leaves the recovery quota unused when a pending non-fatal recovery is skipped on pause',()=>{
        const {monitor,hls,callbacks,events}=monitorFixture()
        expect(monitor.recover('network',false)).toBe(true)
        monitor.pause()
        vi.advanceTimersByTime(1)
        expect(hls.startLoad).not.toHaveBeenCalled()
        expect(callbacks.error).not.toHaveBeenCalled()
        events.playing()
        expect(monitor.recover('network',false)).toBe(true)
        vi.advanceTimersByTime(1)
        expect(hls.startLoad).toHaveBeenCalledWith(42)
        expect(callbacks.diagnostic).toHaveBeenCalledWith({kind:'recovery',reason:'network'})
        events.playing()
        monitor.destroy()
        expect(vi.getTimerCount()).toBe(0)
    })
    it('reconnects a frozen decoder with buffered video and preserves its position',()=>{
        const {video,hls,callbacks,events}=setup({recovery:true})
        video.webkitDecodedFrameCount=72
        video.readyState=4
        video.buffered={length:1,start:()=>0,end:()=>60}
        vi.advanceTimersByTime(7100)
        expect(callbacks.reattach).toHaveBeenCalledOnce()
        hls.emit('attached')
        expect(hls.startLoad).toHaveBeenCalledWith(42)
        expect(callbacks.play).toHaveBeenCalledOnce()
        events.playing()
    })
    it('forwards a timeout once even if the source remains stalled',()=>{
        const {callbacks}=setup({recovery:true})
        vi.advanceTimersByTime(60000)
        expect(callbacks.error).toHaveBeenCalledOnce()
    })
    it.each([0,1])('does not autoplay after pause during manifest retry at %d ms',delay=>{
        const {hls,stream,callbacks}=setup({recovery:true})
        hls.emit('error',{type:'network',details:'manifestLoadError',fatal:true})
        if(delay) vi.advanceTimersByTime(delay)
        stream.pauseRecovery()
        vi.advanceTimersByTime(1)
        expect(hls.loadSource).toHaveBeenCalledTimes(2)
        hls.emit('loaded')
        vi.advanceTimersByTime(16000)
        expect(callbacks.play).not.toHaveBeenCalled()
        expect(callbacks.error).not.toHaveBeenCalled()
    })
    it('cancels work on close and rejects callbacks from old sources',()=>{
        const {stream,hls,callbacks}=setup({recovery:true})
        stream.recoverMedia()
        vi.advanceTimersByTime(1)
        stream.destroy()
        hls.emit('attached')
        hls.emit('loaded')
        vi.advanceTimersByTime(30000)
        expect(callbacks.play).not.toHaveBeenCalled()
        expect(callbacks.error).not.toHaveBeenCalled()
        expect(vi.getTimerCount()).toBe(0)
    })
    it('drops a cancelled media-attach listener without reviving the dead source',()=>{
        const {stream,hls,callbacks}=setup({recovery:true})
        hls.emit('error',{type:'media',details:'decode',fatal:true})
        vi.advanceTimersByTime(1)
        expect(hls.startLoad).not.toHaveBeenCalled()
        stream.destroy()
        hls.emit('attached')
        expect(hls.startLoad).not.toHaveBeenCalled()
        expect(callbacks.play).not.toHaveBeenCalled()
    })
    it('leaves the stream to hls.js when a starvation series outlives the quota',()=>{
        const {hls,callbacks,events}=setup({recovery:true})
        vi.advanceTimersByTime(7100)
        expect(hls.startLoad).toHaveBeenCalledWith(42)
        events.playing()
        vi.advanceTimersByTime(20000)
        expect(hls.startLoad).toHaveBeenCalledOnce()
        expect(callbacks.error).not.toHaveBeenCalled()
    })
    it('cancels a paused fatal decoder recovery at its watchdog deadline',()=>{
        const {stream,hls,callbacks}=setup({recovery:true})
        hls.emit('error',{type:'media',details:'decode',fatal:true})
        stream.pauseRecovery()
        vi.advanceTimersByTime(1)
        expect(callbacks.reattach).toHaveBeenCalledOnce()
        vi.advanceTimersByTime(15000)
        expect(callbacks.error).not.toHaveBeenCalled()
        hls.emit('attached')
        expect(hls.startLoad).not.toHaveBeenCalled()
        stream.destroy()
        expect(vi.getTimerCount()).toBe(0)
    })
    it('restarts at a fresh seek target captured during detach',()=>{
        const {hls,video}=setup({recovery:true})
        hls.emit('error',{type:'media',details:'decode',fatal:true})
        vi.advanceTimersByTime(1)
        video.seeking=true
        video.currentTime=77
        hls.emit('attached')
        expect(hls.startLoad).toHaveBeenCalledWith(77)
    })
    it('keeps the watchdog armed through a pause during a decoder recovery and cancels its listener at the deadline',()=>{
        const {stream,hls,callbacks}=setup({recovery:true})
        hls.emit('error',{type:'media',details:'decode',fatal:true})
        vi.advanceTimersByTime(1)
        stream.pauseRecovery()
        vi.advanceTimersByTime(15000)
        expect(callbacks.error).not.toHaveBeenCalled()
        hls.emit('attached')
        expect(hls.startLoad).not.toHaveBeenCalled()
        stream.destroy()
        expect(vi.getTimerCount()).toBe(0)
    })
    it('rearms the watchdog through a transient block instead of orphaning a detached decoder',()=>{
        const {hls,document,callbacks}=setup({recovery:true})
        hls.emit('error',{type:'media',details:'decode',fatal:true})
        vi.advanceTimersByTime(1)
        document.hidden=true
        vi.advanceTimersByTime(15000)
        expect(callbacks.error).not.toHaveBeenCalled()
        document.hidden=false
        vi.advanceTimersByTime(15000)
        expect(callbacks.error).toHaveBeenCalledWith('HLS recovery failed',true)
        hls.emit('attached')
        expect(hls.startLoad).not.toHaveBeenCalled()
        expect(vi.getTimerCount()).toBe(0)
    })
})

describe('vanilla recovery quota',()=>{
    it('recovers a fatal media error once before failing over',()=>{
        const {hls,callbacks}=setup({enabled:false})
        hls.emit('error',{type:'media',details:'fragDecode',fatal:true})
        expect(hls.recoverMediaError).toHaveBeenCalledOnce()
        expect(callbacks.error).not.toHaveBeenCalled()
        expect(callbacks.diagnostic).toHaveBeenCalledWith({kind:'recovery',reason:'media'})
        hls.emit('error',{type:'media',details:'fragDecode',fatal:true})
        expect(hls.recoverMediaError).toHaveBeenCalledOnce()
        expect(callbacks.error).toHaveBeenCalledWith('details [fragDecode] fatal [true]',true)
    })
    it('restarts a fatal network error once at the current position',()=>{
        const {hls,callbacks}=setup({enabled:false})
        hls.emit('error',{type:'network',details:'fragLoad',fatal:true})
        expect(hls.startLoad).toHaveBeenCalledWith(42)
        expect(callbacks.diagnostic).toHaveBeenCalledWith({kind:'recovery',reason:'network'})
        hls.emit('error',{type:'network',details:'fragLoad',fatal:true})
        expect(hls.startLoad).toHaveBeenCalledOnce()
        expect(callbacks.error).toHaveBeenCalledWith('details [fragLoad] fatal [true]',true)
    })
    it('keeps separate quotas per error type',()=>{
        const {hls,callbacks}=setup({enabled:false})
        hls.emit('error',{type:'media',details:'fragDecode',fatal:true})
        hls.emit('error',{type:'network',details:'fragLoad',fatal:true})
        expect(hls.recoverMediaError).toHaveBeenCalledOnce()
        expect(hls.startLoad).toHaveBeenCalledWith(42)
        expect(callbacks.error).not.toHaveBeenCalled()
    })
    it('leaves manifest load failures to the internal retry and parse errors to their special case',()=>{
        const {hls,callbacks}=setup({enabled:false})
        hls.emit('error',{type:'network',details:'manifestLoadError',fatal:true})
        hls.emit('error',{type:'network',details:'manifestLoadTimeOut',fatal:true})
        expect(hls.startLoad).not.toHaveBeenCalled()
        expect(callbacks.error).toHaveBeenCalledTimes(2)
        hls.emit('error',{type:'network',details:'manifestParsingError',fatal:true})
        expect(hls.recoverMediaError).not.toHaveBeenCalled()
        expect(hls.startLoad).not.toHaveBeenCalled()
        hls.emit('error',{type:'network',details:'manifestParsingError',fatal:true,reason:'no EXTM3U delimiter'})
        expect(callbacks.load).toHaveBeenCalledWith(url)
        expect(hls.startLoad).not.toHaveBeenCalled()
        hls.emit('error',{type:'media',details:'manifestIncompatibleCodecsError',fatal:true})
        expect(hls.recoverMediaError).not.toHaveBeenCalled()
        expect(callbacks.error).toHaveBeenCalledTimes(4)
        hls.emit('error',{type:'media',details:'fragDecodeError',fatal:true})
        expect(hls.recoverMediaError).toHaveBeenCalledOnce()
    })
    it('ignores non-fatal errors and stale sources',()=>{
        const {hls,callbacks}=setup({enabled:false})
        hls.emit('error',{type:'media',details:'fragDecode',fatal:false})
        expect(hls.recoverMediaError).not.toHaveBeenCalled()
        expect(callbacks.error).toHaveBeenCalledWith('details [fragDecode] fatal [false]',false)
        callbacks.error.mockClear()
        callbacks.current.mockReturnValue(false)
        hls.emit('error',{type:'media',details:'fragDecode',fatal:true})
        expect(hls.recoverMediaError).not.toHaveBeenCalled()
        expect(callbacks.error).not.toHaveBeenCalled()
    })
    it('restarts a frozen decoder once without a monitor even under a vidaa profile',()=>{
        const {hls,callbacks}=setup({recovery:false})
        hls.emit('error',{type:'media',details:'fragDecode',fatal:true})
        expect(hls.recoverMediaError).toHaveBeenCalledOnce()
        expect(callbacks.error).not.toHaveBeenCalled()
    })
})

describe('vanilla program reuse',()=>{
    it('saves the manual panel pick instead of the ABR-active level',()=>{
        const {hls,stream}=setup({enabled:false})
        hls.emit('parsed')
        expect(stream.currentLevel()).toBe(-1)
        const built=stream.buildLevels()
        expect(stream.currentLevel()).toBe(-1)
        expect(built.levels[0].title).toBe('AUTO')
        expect(built.levels[2].quality).toBe('2160p')
        built.levels[2].enabled=true
        expect(hls.manualLevel).toBe(1)
        expect(stream.currentLevel()).toBe(1)
    })
    it('rebuilds levels on repeated level switches without redefining panel setters',()=>{
        const {hls,stream,callbacks}=setup({enabled:false})
        expect(()=>hls.emit('switch',{level:0})).not.toThrow()
        expect(()=>hls.emit('switch',{level:2})).not.toThrow()
        expect(()=>stream.buildLevels()).not.toThrow()
        expect(callbacks.levels).toHaveBeenCalledTimes(2)
        // Внешнее ревью 2027-01: список теперь [AUTO, ...уровни] — сами объекты уровней не копируются
        expect(callbacks.levels.mock.calls[1][0]).toHaveLength(4)
        expect(callbacks.levels.mock.calls[1][0][1]).toBe(hls.levels[0])
    })
    // Внешнее ревью 2027-01: ручной выбор качества в vanilla вешал уровень без возврата к авто
    it('gives vanilla an AUTO row to undo a manual pin',()=>{
        const {hls,stream}=setup({enabled:false})
        hls.emit('parsed')
        let built=stream.buildLevels()
        expect(built.levels[0].title).toBe('AUTO')
        expect(built.levels[0].selected).toBe(true)
        expect(built.current).toBe('AUTO')
        expect(built.levels.slice(1).every(l=>!l.selected)).toBe(true)
        built.levels[1].enabled=true
        expect(hls.manualLevel).toBe(0)
        built=stream.buildLevels()
        expect(built.levels[0].selected).toBe(false)
        expect(built.current).toBe('1080p')
        built.levels[0].enabled=true
        expect(hls.manualLevel).toBe(-1)
        expect(stream.currentLevel()).toBe(-1)
        built=stream.buildLevels()
        expect(built.current).toBe('AUTO')
        expect(built.levels[0].selected).toBe(true)
        expect(built.levels.slice(1).every(l=>!l.selected)).toBe(true)
    })
})

describe('parser manifest config',()=>{
    it('passes the manifest timeout and retry cap under the keys this hls build actually reads',()=>{
        const {hls}=setup({enabled:false,data:{hls_manifest_timeout:60000,hls_retry_timeout:15000}})
        expect(hls.config.manifestLoadTimeout).toBeUndefined()
        expect(hls.config.manifestLoadMaxRetryTimeout).toBeUndefined()
        const policy=hls.config.manifestLoadPolicy.default
        expect(policy).toMatchObject({maxTimeToFirstByteMs:60000,maxLoadTimeMs:60000})
        expect(policy.timeoutRetry).toMatchObject({maxNumRetry:2,retryDelayMs:0,maxRetryDelayMs:0})
        expect(policy.errorRetry).toMatchObject({maxNumRetry:1,retryDelayMs:1e3,maxRetryDelayMs:15000})
    })
})
describe('native parser quality',()=>{
    it('skips the duplicate manifest parse when playdata already lists qualities',()=>{
        const {hls,choice,callbacks}=setup({enabled:false,data:{hls_type:'native',quality:{'1080p':url+'?q=1080','720p':url+'?q=720'}}})
        expect(choice.use_program).toBe(false)
        expect(hls).toBeUndefined()
        expect(callbacks.load).toHaveBeenCalledWith(url)
        expect(callbacks.levels).not.toHaveBeenCalled()
    })
    it('still parses with a fixed profile so it can pin the start level url',()=>{
        const {hls,callbacks}=setup({engine:'native',mode:'fixed',data:{quality:{'1080p':url+'?q=1080','720p':url+'?q=720'}}})
        expect(hls.loadSource).toHaveBeenCalledWith(url)
        expect(callbacks.load).not.toHaveBeenCalled()
    })
    it('parses anyway for an empty quality map — the panel needs the manifest list',()=>{
        for(const quality of [{},[]]){
            const {hls,choice,callbacks}=setup({enabled:false,data:{hls_type:'native',quality}})
            expect(choice.use_program).toBe(false)
            expect(hls.loadSource).toHaveBeenCalledWith(url)
            expect(callbacks.load).not.toHaveBeenCalled()
        }
    })
})
