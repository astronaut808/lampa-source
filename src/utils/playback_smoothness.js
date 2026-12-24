// VIDAA online HLS only. The legacy freeze observer has its own sampling cadence.
function validCount(value){
    return Number.isInteger(value) && value >= 0 && value <= 9007199254740991
}

function counters(video){
    try{
        const quality = video.getVideoPlaybackQuality?.()
        const total = quality ? quality.totalVideoFrames : video.webkitDecodedFrameCount
        const dropped = quality ? quality.droppedVideoFrames : video.webkitDroppedFrameCount
        if(validCount(total)){
            return {total, dropped: validCount(dropped) && dropped <= total ? dropped : null}
        }
    }
    catch(e){}
    return null
}

function createSmoothness(video, started){
    const state = {fps:null, source:'', dropped:null, gaps:null, max_gap_ms:null, delayed_callbacks:0, late_ticks:null, max_tick_lag_ms:null}
    let previous, frame, callback, burst, stableSince = 0, nextBurst = 0, measuredAt = 0
    const clock = typeof performance !== 'undefined' && typeof performance.now === 'function'
    let supported = clock && typeof video.requestVideoFrameCallback === 'function'
    const active = ()=>started() && !document.hidden && !video.paused && !video.seeking && !video.ended &&
        video.readyState >= 2 && video.currentTime > 0 && video.playbackRate === 1

    function stopBurst(){
        if(callback != null){
            try{ video.cancelVideoFrameCallback?.(callback) }
            catch(e){}
        }
        callback = null
        burst = frame = null
    }

    function reset(){
        stopBurst()
        previous = null
        stableSince = nextBurst = measuredAt = 0
        state.fps = state.dropped = null
        state.source = ''
    }

    function tick(){
        if(!active()) return reset()
        const now = clock ? performance.now() : Date.now()
        if(!stableSince) stableSince = now
        const current = counters(video)
        const media = video.currentTime * 1000
        const elapsed = previous && now - previous.now
        const advance = previous && media - previous.media
        if(clock && previous && previous.now - stableSince >= 3000 && advance > 0 && Math.abs(advance - elapsed) <= 250){
            state.late_ticks ??= 0
            state.max_tick_lag_ms ??= 0
            if(elapsed >= 1100){
                state.late_ticks++
                state.max_tick_lag_ms = Math.max(state.max_tick_lag_ms, Math.round(elapsed - 1000))
            }
        }
        if(previous && (elapsed > 1500 || advance <= 0 || Math.abs(advance - elapsed) > 250)){
            reset()
            return
        }
        if(now - stableSince >= 3000 && previous){
            if(state.source === 'presented' && now - measuredAt > 6000){
                state.fps = null
                state.source = ''
            }
            const before = previous.current
            const delta = current && before && current.total - before.total
            if(delta > 0 && delta <= elapsed * 0.24 && current.dropped != null &&
                before.dropped != null && current.dropped >= before.dropped && current.dropped - before.dropped <= delta){
                state.dropped = current.dropped
                if(state.source !== 'presented'){
                    state.fps = Math.round((delta - current.dropped + before.dropped) * 10000 / elapsed) / 10
                    state.source = 'quality'
                }
            }
            else{
                state.dropped = null
                if(state.source === 'quality'){
                    state.fps = null
                    state.source = ''
                }
            }
            if(supported && now >= nextBurst){
                stopBurst()
                nextBurst = now + 5000
                burst = {start:now, count:0}
                request(burst)
            }
        }
        previous = {now, media, current}
    }

    function request(series){
        try{
            callback = video.requestVideoFrameCallback((now, metadata)=>{
                if(series !== burst) return
                callback = null
                if(!active()) return reset()
                if(now - burst.start > 1500) return stopBurst()
                const {presentedFrames: count, presentationTime: time, mediaTime} = metadata || {}
                if(!validCount(count) || count <= 0 || !Number.isFinite(time) || !Number.isFinite(mediaTime)) return
                if(time < burst.start || time > now) return
                const delay = now - time
                if(delay > 50) state.delayed_callbacks++
                if(frame){
                    const gap = time - frame.time
                    const advance = (mediaTime - frame.mediaTime) * 1000
                    const delta = count - frame.count
                    if(gap <= 0 || gap >= 500 || advance <= 0 || delta <= 0 || delta > gap * 0.24) return stopBurst()
                    if(delta === 1 && delay >= 0 && delay <= 50 && frame.delay >= 0 && frame.delay <= 50 && advance < 100){
                        state.gaps ??= 0
                        state.max_gap_ms ??= 0
                        if(gap >= 100){
                            state.gaps++
                            state.max_gap_ms = Math.max(state.max_gap_ms, Math.floor(gap))
                        }
                    }
                }
                frame = {count, time, mediaTime, delay}
                if(!burst.count) burst.first = frame
                burst.count++
                if(now - burst.start < 1000 && burst.count < 90) return request(burst)
                const duration = time - burst.first.time
                if(duration >= 500){
                    state.fps = Math.round((count - burst.first.count) * 10000 / duration) / 10
                    state.source = 'presented'
                    measuredAt = now
                }
            })
        }
        catch(e){ supported = false }
    }

    document.addEventListener('visibilitychange', reset)
    const timer = setInterval(tick, 1000)
    return {
        state, reset,
        destroy(){
            clearInterval(timer)
            document.removeEventListener('visibilitychange', reset)
            stopBurst()
        }
    }
}

export default createSmoothness
