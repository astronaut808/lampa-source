import CustomConfig from '../../../custom/config'
import Storage from '../../../core/storage/storage'
import Utils from '../../../utils/utils'
import {sample, detectIssue} from '../../../utils/playback_observer'

function profile(src, data, tv){
    if(!CustomConfig.vidaa4kEnabled || !data || tv || data.iptv || data.tv || data.live || data.torrent_hash || data.trailer) return null
    if(!/^https?:\/\//i.test(src)) return null

    const link = document.createElement('a')
    link.href = src
    const key = link.host && !data.hls_type ? 'vidaa_engine_' + Utils.hash(link.host) : ''
    return {
        key,
        engine: key ? Storage.get(key, 'auto') : 'auto',
        mode: Storage.field('vidaa_quality') || 'priority',
        buffer: CustomConfig.vidaaBufferEnabled,
        recovery: CustomConfig.vidaaRecoveryEnabled
    }
}

function chooseLevel(levels){
    let best = -1, lowest = -1
    const size = (level)=>level.width || level.height * 16/9
    levels.forEach((level, index)=>{
        if(!level || !(level.width || level.height)) return
        if(lowest < 0 || size(level) < size(levels[lowest])) lowest = index
        if(level.height > 2160 || level.width > 4096) return
        if(best < 0 || size(level) >= size(levels[best])) best = index
    })
    return best >= 0 ? best : lowest
}

// One network restart and one decoder reattachment per source, independent of telemetry.
function monitor(hls, video, src, callbacks){
    let samples = [], previous = '', network = false, media = false, closed = false
    let pending, deadline, attached, paused = false, pendingKind, pendingFatal
    const active = ()=>!closed && callbacks.current()
    const blocked = ()=>document.hidden || video.seeking || video.ended || video.rewind || callbacks.busy() ||
        document.pictureInPictureElement === video || hls.levels.some(level=>level.details && level.details.live)

    function cancel(){
        clearTimeout(pending)
        clearTimeout(deadline)
        pending = deadline = null
        if(attached) hls.off(Hls.Events.MEDIA_ATTACHED, attached)
        attached = null
        samples = []
        previous = ''
    }

    function destroy(){
        closed = true
        cancel()
        clearInterval(timer)
        video.removeEventListener('playing', playing)
    }

    function fail(){
        if(!active()) return
        destroy()
        callbacks.error('HLS recovery failed', true)
    }

    function recover(kind, fatal = true){
        if(!active() || paused || blocked() || hls.media !== video) return false
        if(pending || attached){
            // A new fatal error makes an unrelated or non-fatal attempt obsolete: report it now instead of swallowing it.
            if(!fatal || (kind === pendingKind && pendingFatal)) return true
            cancel()
            fail()
            return true
        }
        const decoder = kind === 'media'
        const manifest = kind === 'manifest'
        if(decoder ? media : network) return false
        if(!manifest && (video.paused || !(video.currentTime > 0) || !isFinite(video.duration))) return false

        const position = video.currentTime
        const audio = hls.audioTrack, subtitle = hls.subtitleTrack

        cancel()
        pendingKind = kind
        pendingFatal = fatal
        pending = setTimeout(()=>{
            pending = null
            if(!active()) return
            // A consumed fatal error still needs a source after Pause, but must not autoplay.
            if(paused && !fatal) return
            if(blocked() || hls.media !== video || (!manifest && video.paused && !paused)){
                if(fatal) fail()
                return
            }
            // The quota is spent only on a real attempt, so an early return above leaves it unused.
            if(decoder) media = true
            else network = true
            callbacks.diagnostic({kind:'recovery', reason:kind})
            if(!active()) return
            // Watchdog contract: monitor/user pause cancels; a paused non-decoder stream cancels; a transient block (hidden/seeking/busy/PiP/live) rearms so a detached decoder recovery can never be orphaned without escalation; anything else fails.
            // shortcut: watchdog fixed 15s; playdata.hls_manifest_timeout > 15000 can false-fail manifest recovery; derive from playdata when needed
            const watchdog = ()=>{
                if(!active()) return
                if(paused || (video.paused && !manifest && !attached)) cancel()
                else if(blocked()) deadline = setTimeout(watchdog, 15000)
                else fail()
            }
            deadline = setTimeout(watchdog, 15000)
            try{
                if(manifest) return hls.loadSource(src)
                hls.stopLoad()
                if(!active()) return
                if(!decoder) return hls.startLoad(video.currentTime)

                callbacks.reattach()
                hls.detachMedia()
                if(!active()) return
                attached = ()=>{
                    attached = null
                    if(!active() || hls.media !== video) return
                    // A seek during detach/attach makes the captured position stale; honor the fresh target instead.
                    hls.startLoad(video.seeking ? video.currentTime : position)
                    if(!active()) return
                    if(audio >= 0 && hls.audioTrack !== audio) hls.audioTrack = audio
                    if(subtitle >= 0 && hls.subtitleTrack !== subtitle) hls.subtitleTrack = subtitle
                    if(!paused && !document.hidden && active()) callbacks.play()
                    else cancel()
                }
                hls.once(Hls.Events.MEDIA_ATTACHED, attached)
                hls.attachMedia(video)
            }
            catch(e){ fail() }
        }, 0)
        return true
    }

    function tick(){
        if(!active() || paused || hls.media !== video || blocked() || video.paused || !isFinite(video.duration) || video.currentTime <= 0){
            samples = []
            previous = ''
            return
        }
        samples.push(sample(video, Date.now()))
        if(samples.length > 4) samples.shift()
        if(samples.length < 4) return
        let issue = detectIssue(samples)
        if(issue && issue === previous && !deadline){
            const kind = issue === 'buffer_starvation' ? 'network' : 'media'
            // Quota exhaustion must not kill playback: hls.js keeps its own error handling, so never fail() from here.
            if(!recover(kind, false)){
                samples = []
                previous = ''
            }
            return
        }
        previous = issue
        samples = [samples[samples.length - 1]]
    }

    const timer = setInterval(tick, 1000)
    function playing(){
        paused = false
        if(deadline && !attached) cancel()
    }
    video.addEventListener('playing', playing)

    return {
        recover,
        canPlay: ()=>!paused,
        pause(){
            paused = true
            // An in-flight attempt keeps its watchdog; the paused branch above cancels it at the deadline.
            if(!attached && !pending) cancel()
        },
        destroy
    }
}

export default {profile, chooseLevel, monitor}
