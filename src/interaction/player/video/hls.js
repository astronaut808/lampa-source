import Platform from '../../../core/platform'
import Storage from '../../../core/storage/storage'
import Lang from '../../../core/lang'
import Utils from '../../../utils/utils'
import Info from '../info'
import Vidaa from './vidaa'
import Cue from '../subtitles/cue'

let monitor, profile, fragment
let _hls = null
let _hls_parser = null
let _hls_subs_cues = {}
let _hls_subs_active_track = -1

function levelName(level){
    let level_width  = level.width || 0
    let level_height = level.height || 0

    let levels = [240, 360, 480, 720, 1080, 1440, 2160]

    let name = levels.find(size=>{
        let quality_width  = Math.round(size * 1.777)
        let quality_height = size

        let w = level_width > quality_width - 50 && level_width < quality_width + 50
        let h = level_height > quality_height - 50 && level_height < quality_height + 50

        return w || h
    })

    return name ? name + 'p' : level.qu ? level.qu : level.width ? level.height + 'p' : 'AUTO'
}

function levelDefault(where){
    let start_level = where.levels.find((level)=>{
        let level_width  = level.width || 0
        let level_height = level.height || 0

        let quality_width  = Math.round(Storage.field('video_quality_default') * 1.777)
        let quality_height = Storage.field('video_quality_default')

        let w = level_width > quality_width - 50 && level_width < quality_width + 50
        let h = level_height > quality_height - 50 && level_height < quality_height + 50

        return w || h
    })

    return start_level ? where.levels.indexOf(start_level) : where.currentLevel
}

function fragmentStats(data){
    data = data || {}
    const frag = data.frag || {}
    const part = data.part || frag
    const stats = part.stats || data.stats || {}
    const loading = stats.loading || {}
    const elapsed = (loading.end ?? stats.tload) - (loading.start ?? stats.trequest)
    const bytes = Math.max(0, Number(stats.loaded ?? stats.total) || 0)
    return {
        kind: 'fragment_loaded',
        bytes,
        duration_ms: Math.max(0, Math.round(elapsed || 0)),
        throughput_bps: elapsed > 0 ? Math.round(bytes * 8000 / elapsed) : 0,
        bitrate_bps: part.duration > 0 ? Math.round(bytes * 8 / part.duration) : 0
    }
}

function bitrate(seconds){
    if(profile){
        if(!fragment) return
        const parts = []
        if(fragment.throughput_bps) parts.push(Lang.translate('title_channel') + ' ' + (fragment.throughput_bps / 1e6).toFixed(2) + ' ' + Lang.translate('speed_mb'))
        if(fragment.bitrate_bps) parts.push(Lang.translate('torrent_item_bitrate') + ' ~' + (fragment.bitrate_bps / 1e6).toFixed(2) + ' ' + Lang.translate('speed_mb'))
        parts.push(Lang.translate('title_buffer') + ' ' + Utils.secondsToTimeHuman(seconds))
        Info.set('bitrate', parts.join(' &nbsp;•&nbsp; '))
        return
    }
    // Vanilla path unchanged: without a vidaa profile the stock hls.js stats remain the only source.
    if(_hls && _hls.streamController && _hls.streamController.fragPlaying && _hls.streamController.fragPlaying.baseurl && _hls.streamController.fragPlaying.stats){
        let ch = Lang.translate('title_channel') + ' ' + parseFloat(_hls.streamController.fragLastKbps / 1000).toFixed(2) + ' ' + Lang.translate('speed_mb')
        let bt = ' &nbsp;•&nbsp; ' + Lang.translate('torrent_item_bitrate') + ' ~' + parseFloat(_hls.streamController.fragPlaying.stats.total / 1000000 / 10 * 8).toFixed(2) + ' ' + Lang.translate('speed_mb')
        let bf = ' &nbsp;•&nbsp; ' + Lang.translate('title_buffer') + ' ' + Utils.secondsToTimeHuman(seconds)

        Info.set('bitrate', ch + bt + bf)
    }
}

function update(seconds){
    if(!_hls || _hls_subs_active_track < 0) return

    let cues = _hls_subs_cues[_hls_subs_active_track]

    if(!cues) return

    let active = null

    for(let i = 0; i < cues.length; i++){
        let c = cues[i]

        if(c.startTime <= seconds && seconds < c.endTime){
            active = c
            break
        }
    }

    Cue.draw(active ? (active.text || '') : '')
}

// this hls.js build (1.4.7) reads only manifestLoadPolicy; legacy manifestLoading* keys are dead Defaults entries
function manifestPolicy(timeout, retry){
    return {default: {
        maxTimeToFirstByteMs: timeout, maxLoadTimeMs: timeout,
        timeoutRetry: {maxNumRetry: 2, retryDelayMs: 0, maxRetryDelayMs: 0},
        errorRetry: {maxNumRetry: 1, retryDelayMs: 1000, maxRetryDelayMs: retry}
    }}
}

function shouldUseProgram(videoEl, playdata, src, tv){
    const options = Vidaa.profile(src, playdata, tv)
    let use_program = Storage.field('player_hls_method') == 'hlsjs' || Platform.chromeVersion() > 120
    let hls_type    = playdata.hls_type || (options && options.engine)
    let hls_native  = videoEl.canPlayType('application/vnd.apple.mpegurl')

    if(Platform.is('tizen') && Storage.field('player') == 'tizen') use_program = false
    else if(Platform.is('orsay') && Storage.field('player') == 'orsay') use_program = false
    else if(!use_program && !hls_native) use_program = true

    if(hls_type == 'hlsjs')                     use_program = true
    else if(hls_type == 'native' && hls_native) use_program = false

    if(!Hls.isSupported()) use_program = false

    return { use_program, hls_native, options }
}

function createProgram(src, videoEl, playdata, callbacks, options){
    profile = options
    fragment = null
    let timeout = playdata.hls_manifest_timeout || 10000

    console.log('Player','hls start program')

    const instance = _hls = new Hls({
        ...(profile ? {autoStartLoad: false} : {}),
        ...(profile && profile.buffer ? {
            maxBufferLength: 40, maxMaxBufferLength: 60,
            maxBufferSize: 100 * 1024 * 1024, backBufferLength: 15
        } : {}),
        manifestLoadPolicy: manifestPolicy(timeout, playdata.hls_retry_timeout || 30000),
        renderTextTracksNatively: false,
        xhrSetup: function(xhr){
            xhr.timeout = timeout
            xhr.ontimeout = function(){
                console.log('Player','hls manifestLoadTimeout')
            }
        }
    })

    const current = ()=>instance === _hls && callbacks.current()
    let recovered = {}
    if(profile && profile.recovery) monitor = Vidaa.monitor(instance, videoEl, src, callbacks)

    instance.on(Hls.Events.ERROR, function(_, data){
        if(!current()) return
        console.log('Player','hls error', data.reason, data.details, data.fatal)

        if(callbacks.diagnostic){
            callbacks.diagnostic({
                kind: 'error',
                reason: data.reason || '',
                details: data.details || '',
                fatal: Boolean(data.fatal)
            })
        }

        if(!current()) return
        if(monitor && data.fatal){
            // only manifest load/timeout are worth the mirror retry; parse/codecs fatals reload a broken
            // playlist or reattach a doomed decoder — leave them to their own handling below, just tear down
            const hopeless = typeof data.details === 'string' && data.details.indexOf('manifest') === 0 &&
                data.details !== Hls.ErrorDetails.MANIFEST_LOAD_ERROR && data.details !== Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT
            if(!hopeless){
                if(data.type === Hls.ErrorTypes.NETWORK_ERROR){
                    const manifest = data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR || data.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT
                    if(monitor.recover(manifest ? 'manifest' : 'network')) return
                }
                if(data.type === Hls.ErrorTypes.MEDIA_ERROR && monitor.recover('media')) return
            }
            monitor.destroy()
        }
        if(!monitor && data.fatal){
            // hls.js gives up on fatal without a try; every manifest-* failure (load, timeout, parse, codecs)
            // has its own retry/fallback below — startLoad/recoverMediaError cannot fix a broken playlist
            // (retries are bounded by manifestLoadPolicy, see manifestPolicy)
            const manifest = typeof data.details === 'string' && data.details.indexOf('manifest') === 0
            const kind = manifest ? '' : data.type === Hls.ErrorTypes.MEDIA_ERROR ? 'media'
                : data.type === Hls.ErrorTypes.NETWORK_ERROR ? 'network' : ''
            if(kind && !recovered[kind]){
                recovered[kind] = true
                console.log('Player','hls recovery', kind)
                if(callbacks.diagnostic) callbacks.diagnostic({kind:'recovery', reason:kind})
                if(kind === 'media') instance.recoverMediaError()
                else instance.startLoad(videoEl.currentTime)
                return
            }
        }
        if(data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR){
            if(data.reason === "no EXTM3U delimiter"){
                callbacks.load(src)
            }
            else{
                callbacks.error('details ['+data.details+'] fatal ['+data.fatal+']', data.fatal)
            }
        }
        else{
            callbacks.error('details ['+data.details+'] fatal ['+data.fatal+']', data.fatal)
        }
    })

    instance.on(Hls.Events.MANIFEST_LOADED, function(){
        if(!current() || (monitor && !monitor.canPlay())) return
        callbacks.play()
    })

    instance.on(Hls.Events.MANIFEST_PARSED, function(){
        if(!current()) return
        if(!profile){
            // startLevel keeps ABR free: currentLevel would pin the level and block auto-downgrade on weak lines
            instance.startLevel = levelDefault(instance)
            return
        }
        const best = Vidaa.chooseLevel(instance.levels)
        if(best >= 0 && profile.mode === 'fixed') instance.loadLevel = best
        if(best >= 0 && profile.mode === 'priority'){
            instance.startLevel = best
            instance.autoLevelCapping = best
        }
        instance.startLoad(-1)
    })

    instance.on(Hls.Events.FRAG_LOADED, function(_, data){
        if(!current()) return
        if(!profile){
            // Baseline vanilla schema, emitted for every event; the fragment cache and filters are profile-only.
            let stats = data && data.stats || {}
            let started = Number(stats.trequest) || 0
            let finished = Number(stats.tload) || 0

            if(callbacks.diagnostic){
                callbacks.diagnostic({
                    kind: 'fragment_loaded',
                    duration_ms: Math.max(0, Math.round(finished - started)),
                    bytes: Math.max(0, Math.round(Number(stats.loaded || stats.total) || 0))
                })
            }
            return
        }
        const frag = data && data.frag
        if(!frag || (frag.type && frag.type !== 'main') || frag.sn === 'initSegment' || frag.bitrateTest) return
        fragment = fragmentStats(data)
        if(callbacks.diagnostic) callbacks.diagnostic(fragment)
    })

    instance.on(Hls.Events.LEVEL_SWITCHED, function(_, data){
        if(!current()) return
        let levelIndex = data && data.level
        if(profile && profile.buffer){
            const rate = instance.levels[levelIndex]?.bitrate
            // The time floor in HLS.js can override the byte target on high-bitrate variants.
            if(rate > 0) instance.config.maxBufferLength = Math.max(12, Math.min(40, Math.floor(8 * instance.config.maxBufferSize / rate)))
        }
        if(!profile && callbacks.levels){
            const built = buildLevels()
            if(built) callbacks.levels(built.levels, built.current)
        }
        if(callbacks.diagnostic){
            callbacks.diagnostic({kind: 'level_switched', level: Number(levelIndex) || 0})
        }
    })

    instance.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, function(_event, data){
        if(!current()) return
        if(!data.subtitleTracks || !data.subtitleTracks.length) return

        _hls_subs_cues         = {}
        _hls_subs_active_track = -1

        let subs = data.subtitleTracks.map(function(track, i){
            let sub = {
                index:    i,
                label:    track.name || track.lang || ('Subtitle ' + (i + 1)),
                selected: false
            }

            Object.defineProperty(sub, 'mode', {
                set: function(v){
                    if(v == 'showing'){
                        _hls_subs_active_track = i
                        _hls.subtitleTrack     = i

                        Cue.render().removeClass('hide')
                    }
                    else{
                        if(_hls_subs_active_track == i){
                            _hls_subs_active_track = -1
                            _hls.subtitleTrack     = -1

                            Cue.draw('')
                        }
                    }
                },
                get: function(){ return _hls_subs_active_track == i ? 'showing' : 'disabled' }
            })

            return sub
        })

        callbacks.subtitles(subs)
    })

    instance.on(Hls.Events.CUES_PARSED, function(_event, data){
        if(!current()) return
        let idx = _hls.subtitleTrack
        
        if(idx < 0) return

        if(!_hls_subs_cues[idx]) _hls_subs_cues[idx] = []

        data.cues.forEach(function(cue){ _hls_subs_cues[idx].push(cue) })
    })

    instance.loadSource(src)
    if(current()) instance.attachMedia(videoEl)
}

function createParser(src, playdata, callbacks, options){
    // playdata.quality already drives the panel (Option.setLevels ignores parsed levels while qualities are set)
    // and a non-fixed parser would end up loading this same src — skip it to avoid the second manifest download
    // shortcut: skipping drops manifest translate labels by design — the native element exposes its own track
    // titles; only names get poorer, lists/urls unaffected. Empty maps must not skip: the panel needs the manifest
    const has_quality = playdata.quality && Object.keys(playdata.quality).length > 0

    if(has_quality && (!options || options.mode !== 'fixed')){
        console.log('Player','hls parse skipped, qualities provided')
        callbacks.load(src)
        return
    }
    let timeout = playdata.hls_manifest_timeout || 10000
    let send_load_ready = false

    console.log('Player','hls start parse')

    const parser = _hls_parser = new Hls({
        manifestLoadPolicy: manifestPolicy(timeout, playdata.hls_retry_timeout || 30000),
        xhrSetup: function(xhr){
            xhr.timeout = timeout
            xhr.ontimeout = function(){
                console.log('Player','hls manifestLoadTimeout')
            }
        }
    })

    parser.on(Hls.Events.ERROR, function(_, data){
        if(parser !== _hls_parser || !callbacks.current()) return
        console.log('Player','hls parse error', data.reason, data.details, data.fatal)

        if(!send_load_ready) callbacks.load(src)
    })

    parser.on(Hls.Events.MANIFEST_LOADED, function(){
        if(parser !== _hls_parser || !callbacks.current()) return
        if(_hls_parser.audioTracks.length)    callbacks.translate('tracks', _hls_parser.audioTracks.map(a=>({name: a.name})))
        if(_hls_parser.subtitleTracks.length) callbacks.translate('subs', _hls_parser.subtitleTracks.map(a=>({label: a.name})))

        console.log('Player','parse hls audio', _hls_parser.audioTracks.length, _hls_parser.audioTracks.map(a=>a.name))
        console.log('Player','parse hls subs', _hls_parser.subtitleTracks.length, _hls_parser.subtitleTracks.map(a=>a.name))

        if(!_hls_parser.audioTracks.length){
            const adaptive = options && options.mode !== 'fixed'
            let start_level = options ? Vidaa.chooseLevel(parser.levels) : levelDefault(parser)
            let select_level = start_level >= 0 ? _hls_parser.levels[start_level] : _hls_parser.levels[_hls_parser.levels.length - 1]

            let parsed_levels = _hls_parser.levels.map(level=>({
                title: levelName(level),
                quality: levelName(level),
                change_quality: true,
                url: level.url[0],
                selected: !adaptive && level === select_level
            }))

            console.log('Player','set hls levels', parsed_levels)

            if(adaptive) parsed_levels.unshift({title:'AUTO',quality:'AUTO',change_quality:true,url:src,selected:true})
            callbacks.levels(parsed_levels, adaptive ? 'AUTO' : levelName(select_level))
            if(!callbacks.current() || parser !== _hls_parser) return

            console.log('Player','hls select level url:', select_level.url[0])

            callbacks.load(adaptive ? src : select_level.url[0])
        }
        else callbacks.load(src)

        send_load_ready = true
    })
    parser.loadSource(src)
}

function setupAudioTracks(){
    let tracks = audioTracks()

    if(!tracks) return null

    tracks.forEach(track=>{
        if(_hls.audioTrack == track.id) track.selected = true

        Object.defineProperty(track, "enabled", {
            set: (v)=>{ if(v) _hls.audioTrack = track.id },
            get: ()=>{}
        })
    })

    return tracks
}

function audioTracks(){
    return (_hls && _hls.audioTracks && _hls.audioTracks.length) ? _hls.audioTracks : null
}

function buildLevels(savedLevel){
    if(!_hls || !_hls.levels) return null

    let current_level = 'AUTO'

    _hls.levels.forEach((level,i)=>{
        level.title = levelName(level)
        level.quality = level.title

        if(_hls.currentLevel == i){
            current_level  = level.title
            level.selected = true
        }

        // LEVEL_SWITCHED makes buildLevels re-run on the same level objects; a bare defineProperty would throw
        if(!Object.getOwnPropertyDescriptor(level, 'enabled')){
            Object.defineProperty(level, "enabled", {
                set: (v)=>{
                    if(v){
                        if(profile) profile.manual = i
                        _hls.currentLevel = i
                        _hls.levels.map(e=>e.selected = false)
                        level.selected = true
                    }
                },
                get: ()=>{}
            })
        }
    })

    if(typeof savedLevel !== 'undefined' && _hls.levels[savedLevel]){
        _hls.levels.map(e=>e.selected = false)
        _hls.levels[savedLevel].enabled = true
        _hls.levels[savedLevel].selected = true
        current_level = _hls.levels[savedLevel].title
    }
    else{
        if(_hls.currentLevel >= 0) current_level = _hls.levels[_hls.currentLevel].title
    }

    // Внешнее ревью 2027-01: и без профиля (vanilla) панель обязана отдавать AUTO — иначе
    // ручной пин currentLevel не снимается. Для fixed-режима, как и раньше, строки AUTO нет.
    if((profile && profile.mode !== 'fixed') || !profile){
        const instance = _hls
        const auto = {
            title:'AUTO', quality:'AUTO', selected:instance.manualLevel === -1,
            set enabled(value){
                if(!value || instance !== _hls) return
                if(profile) profile.manual = undefined
                instance.currentLevel = -1
            }
        }
        if(auto.selected){
            current_level = 'AUTO'
            instance.levels.forEach(level=>level.selected = false)
        }
        return {levels:[auto, ...instance.levels], current:current_level}
    }
    return {levels: _hls.levels, current: current_level}
}

function currentLevel(){
    if(profile && _hls) return profile.manual ?? -1
    // manualLevel only: currentLevel is the ABR-active level and would pin it on the next source restore
    return _hls ? _hls.manualLevel : undefined
}

function isActive(){
    return !!_hls
}

/**
 * Отцепить видео от hls.js: останавливает загрузку и освобождает MediaSource,
 * а с ним буфер и аппаратный декодер. Сам _hls живет дальше, манифест не перезагружается.
 * @returns {boolean} отцепили или нет
 */
function detach(){
    if(!_hls || !_hls.media) return false
    if(monitor) monitor.pause()

    try{
        _hls.stopLoad()
        _hls.detachMedia()
    }
    catch(e){
        console.log('Player','hls detach error:', e.message)

        return false
    }

    return true
}

/**
 * Прицепить видео обратно и начать загрузку с позиции
 * @param {HTMLVideoElement} videoEl
 * @param {number} position - секунды
 */
function attach(videoEl, position){
    if(!_hls) return false

    const instance = _hls
    instance.once(Hls.Events.MEDIA_ATTACHED, ()=>{
        if(instance === _hls) instance.startLoad(position)
    })

    _hls.attachMedia(videoEl)

    return true
}

function destroyParser(){
    if(_hls_parser){
        const parser = _hls_parser
        _hls_parser = null
        try{ parser.destroy() }
        catch(e){}
    }
}

function destroy(){
    if(monitor) monitor.destroy()
    monitor = profile = fragment = null
    destroyParser()

    _hls_subs_cues = {}
    _hls_subs_active_track = -1

    if(_hls){
        const instance = _hls
        _hls = null
        try{ instance.destroy() }
        catch(e){}
        return true
    }

    return false
}

export default {
    bitrate,
    fragment: ()=>fragment,
    videoCodec: ()=>_hls && _hls.levels[_hls.currentLevel]?.videoCodec,
    pauseRecovery: ()=>monitor && monitor.pause(),
    recoverMedia: ()=>monitor && monitor.recover('media'),
    update,
    shouldUseProgram,
    createProgram,
    createParser,
    setupAudioTracks,
    audioTracks,
    buildLevels,
    currentLevel,
    isActive,
    detach,
    attach,
    destroy,
    destroyParser
}
