#!/usr/bin/env node

'use strict'

const http = require('http')
const fs = require('fs').promises
const path = require('path')
const {createSyntheticMonitor} = require('./synthetic')

const PORT = Number(process.env.METRICS_PORT || 9100)
const DATA_DIR = process.env.METRICS_DATA_DIR || '/data'
const STARTUP_DATA_FILE = path.join(DATA_DIR, 'startup-history.json')
const PLAYBACK_DATA_FILE = path.join(DATA_DIR, 'playback-history.json')
const CARD_DATA_FILE = path.join(DATA_DIR, 'card-history.json')
const NETWORK_DATA_FILE = path.join(DATA_DIR, 'network-history.json')
const SYNTHETIC_DATA_FILE = path.join(DATA_DIR, 'synthetic-history.json')
const STARTUP_HISTORY_LIMIT = 20
const PLAYBACK_HISTORY_LIMIT = 500
const CARD_HISTORY_LIMIT = 500
const NETWORK_HISTORY_LIMIT = 2000
const SYNTHETIC_HISTORY_LIMIT = 1440
const BODY_LIMIT = 64 * 1024

let startupHistory = []
let playbackHistory = []
let cardHistory = []
let networkHistory = []
let syntheticHistory = []
let startupPersistQueue = Promise.resolve()
let playbackPersistQueue = Promise.resolve()
let cardPersistQueue = Promise.resolve()
let networkPersistQueue = Promise.resolve()
let syntheticPersistQueue = Promise.resolve()
let ready
let syntheticMonitor = null

function loadHistory(file, limit){
    return fs.readFile(file, 'utf8').then(data=>{
        let parsed = JSON.parse(data)

        return Array.isArray(parsed) ? parsed.slice(-limit) : []
    }).catch(error=>{
        if(error.code !== 'ENOENT') console.warn('Failed to load metrics history:', error.message)

        return []
    })
}

function initialize(){
    if(!ready){
        ready = fs.mkdir(DATA_DIR, {recursive: true}).then(async ()=>{
            let histories = await Promise.all([
                loadHistory(STARTUP_DATA_FILE, STARTUP_HISTORY_LIMIT),
                loadHistory(PLAYBACK_DATA_FILE, PLAYBACK_HISTORY_LIMIT),
                loadHistory(CARD_DATA_FILE, CARD_HISTORY_LIMIT),
                loadHistory(NETWORK_DATA_FILE, NETWORK_HISTORY_LIMIT),
                loadHistory(SYNTHETIC_DATA_FILE, SYNTHETIC_HISTORY_LIMIT)
            ])

            startupHistory = histories[0]
            playbackHistory = histories[1]
            cardHistory = histories[2]
            networkHistory = histories[3]
            syntheticHistory = histories[4]
        })
    }

    return ready
}

function respond(response, status, data){
    let body = JSON.stringify(data, null, 2) + '\n'

    response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body)
    })
    response.end(body)
}

function persistStartup(){
    startupPersistQueue = startupPersistQueue.then(async ()=>{
        let temporary = STARTUP_DATA_FILE + '.tmp'

        await fs.writeFile(temporary, JSON.stringify(startupHistory) + '\n', 'utf8')
        await fs.rename(temporary, STARTUP_DATA_FILE)
    }).catch(error=>{
        console.error('Failed to persist startup metrics:', error.message)
    })
}

function persistPlayback(){
    playbackPersistQueue = playbackPersistQueue.then(async ()=>{
        let temporary = PLAYBACK_DATA_FILE + '.tmp'

        await fs.writeFile(temporary, JSON.stringify(playbackHistory) + '\n', 'utf8')
        await fs.rename(temporary, PLAYBACK_DATA_FILE)
    }).catch(error=>{
        console.error('Failed to persist playback metrics:', error.message)
    })
}

function persistCard(){
    cardPersistQueue = cardPersistQueue.then(async ()=>{
        let temporary = CARD_DATA_FILE + '.tmp'

        await fs.writeFile(temporary, JSON.stringify(cardHistory) + '\n', 'utf8')
        await fs.rename(temporary, CARD_DATA_FILE)
    }).catch(error=>{
        console.error('Failed to persist card metrics:', error.message)
    })
}

function persistNetwork(){
    networkPersistQueue = networkPersistQueue.then(async ()=>{
        let temporary = NETWORK_DATA_FILE + '.tmp'

        await fs.writeFile(temporary, JSON.stringify(networkHistory) + '\n', 'utf8')
        await fs.rename(temporary, NETWORK_DATA_FILE)
    }).catch(error=>{
        console.error('Failed to persist network metrics:', error.message)
    })
}

function persistSynthetic(){
    syntheticPersistQueue = syntheticPersistQueue.then(async ()=>{
        let temporary = SYNTHETIC_DATA_FILE + '.tmp'

        await fs.writeFile(temporary, JSON.stringify(syntheticHistory) + '\n', 'utf8')
        await fs.rename(temporary, SYNTHETIC_DATA_FILE)
    }).catch(error=>{
        console.error('Failed to persist synthetic metrics:', error.message)
    })
}

function text(value, limit){
    return typeof value === 'string' ? value.slice(0, limit) : ''
}

function number(value, maximum = 24 * 60 * 60 * 1000){
    value = Number(value)

    return Number.isFinite(value) ? Math.max(0, Math.min(maximum, value)) : 0
}

function normalizeNumbers(values, keys){
    let result = {}

    values = values && typeof values === 'object' ? values : {}
    keys.forEach(key=>{
        result[key] = number(values[key])
    })

    return result
}

function choice(value, allowed, fallback = ''){
    return allowed.includes(value) ? value : fallback
}

function normalizePlaybackSample(value){
    if(!value || typeof value !== 'object') return null

    return {
        at_ms: number(value.at_ms),
        media_time_ms: number(value.media_time_ms),
        buffer_ahead_ms: number(value.buffer_ahead_ms),
        ready_state: number(value.ready_state, 4),
        network_state: number(value.network_state, 3),
        paused: Boolean(value.paused),
        seeking: Boolean(value.seeking),
        ended: Boolean(value.ended),
        width: number(value.width, 16384),
        height: number(value.height, 16384),
        frame_counters: Boolean(value.frame_counters),
        decoded_frames: number(value.decoded_frames, 1000000000),
        dropped_frames: number(value.dropped_frames, 1000000000),
        presentation_supported: Boolean(value.presentation_supported),
        presented_frames: number(value.presented_frames, 1000000000),
        presented_media_time_ms: number(value.presented_media_time_ms),
        presentation_gap_ms: number(value.presentation_gap_ms),
        presentation_delay_ms: number(value.presentation_delay_ms),
        control_active: Boolean(value.control_active),
        hidden: Boolean(value.hidden)
    }
}

function normalizePlaybackEdge(value){
    return normalizePlaybackSample(value)
}

function normalizePlaybackCheckpoint(value){
    if(!value || typeof value !== 'object') return null

    return {
        at_ms: number(value.at_ms),
        interval_ms: number(value.interval_ms, 60000),
        media_time_ms: number(value.media_time_ms),
        media_advance_ms: number(value.media_advance_ms, 60000),
        min_buffer_ahead_ms: number(value.min_buffer_ahead_ms),
        min_ready_state: number(value.min_ready_state, 4),
        paused_samples: number(value.paused_samples, 1000),
        seeking_samples: number(value.seeking_samples, 1000),
        presentation_supported: Boolean(value.presentation_supported),
        presented_frame_advance: number(value.presented_frame_advance, 1000000),
        max_presentation_gap_ms: number(value.max_presentation_gap_ms),
        max_presentation_delay_ms: number(value.max_presentation_delay_ms)
    }
}

function normalizePlaybackControlEvent(value){
    if(!value || typeof value !== 'object') return null

    return {
        at_ms: number(value.at_ms),
        category: choice(text(value.category, 20), ['command', 'media', 'engine', 'hls'], ''),
        name: text(value.name, 50),
        reason: text(value.reason, 80),
        value_ms: number(value.value_ms),
        duration_ms: number(value.duration_ms),
        level: number(value.level, 1000),
        fatal: Boolean(value.fatal)
    }
}

function normalizeHlsError(value){
    if(!value || typeof value !== 'object' || typeof value.fatal !== 'boolean') return null
    const result = {
        at_ms: number(value.at_ms),
        details: typeof value.details === 'string' && /^[a-zA-Z0-9_-]{1,50}$/.test(value.details) ? value.details : '',
        fatal: value.fatal
    }
    for(const key of ['control_active', 'paused', 'seeking']){
        if(typeof value[key] === 'boolean') result[key] = value[key]
    }
    for(const key of ['media_time_ms', 'buffer_ahead_ms', 'gap_ms', 'ready_state']){
        const maximum = key === 'ready_state' ? 4 : 86400000
        if(Number.isInteger(value[key]) && value[key] >= 0 && value[key] <= maximum) result[key] = value[key]
    }
    return result
}

function normalizeVidaa(value){
    const smoothness = value.smoothness || {}
    const measured = (input, maximum)=>Number.isFinite(input) && input >= 0 && input <= maximum ? input : null
    const source = choice(smoothness.source, ['presented', 'quality'], '')
    const fps = source ? measured(smoothness.fps, 240) : null
    const gaps = measured(smoothness.gaps, 1000000)
    const stops = measured(smoothness.clock_stops, 1000000)
    return {
        mode: choice(value.mode, ['priority', 'fixed', 'auto'], ''),
        buffer: value.buffer === true,
        recovery: value.recovery === true,
        recoveries: number(value.recoveries, 1000000),
        smoothness: {
            source: fps == null ? '' : source,
            fps,
            dropped: measured(smoothness.dropped, 1000000000),
            gaps,
            max_gap_ms: gaps == null ? null : measured(smoothness.max_gap_ms, 499),
            delayed_callbacks: number(smoothness.delayed_callbacks, 1000000),
            late_ticks: measured(smoothness.late_ticks, 1000000),
            max_tick_lag_ms: measured(smoothness.max_tick_lag_ms, 86400000),
            clock_stops: Number.isInteger(stops) ? stops : null,
            max_clock_stop_ms: Number.isInteger(stops) ? measured(smoothness.max_clock_stop_ms, 86400000) : null
        }
    }
}

function normalizePlaybackDiagnostics(value){
    value = value && typeof value === 'object' ? value : {}

    let connection = value.connection && typeof value.connection === 'object' ? value.connection : {}
    let samples = Array.isArray(value.recent_samples) ? value.recent_samples : []
    let stalls = Array.isArray(value.stalls) ? value.stalls : []
    let frameFreezes = Array.isArray(value.frame_freezes) ? value.frame_freezes : []
    let checkpoints = Array.isArray(value.checkpoints) ? value.checkpoints : []
    let controlEvents = Array.isArray(value.control_events) ? value.control_events : []
    let hls = value.hls && typeof value.hls === 'object' ? value.hls : {}

    return {
        ...(value.vidaa && typeof value.vidaa === 'object' ? {vidaa: normalizeVidaa(value.vidaa)} : {}),
        sample_interval_ms: number(value.sample_interval_ms, 60000),
        connection: {
            effective_type: text(connection.effective_type, 20),
            downlink_mbps: number(connection.downlink_mbps, 100000),
            rtt_ms: number(connection.rtt_ms, 600000),
            save_data: Boolean(connection.save_data)
        },
        recent_samples: samples.slice(-30).map(normalizePlaybackSample).filter(Boolean),
        checkpoints: checkpoints.slice(-120).map(normalizePlaybackCheckpoint).filter(Boolean),
        control_events: controlEvents.slice(-80).map(normalizePlaybackControlEvent).filter(Boolean),
        hls: {
            fragment_loaded_count: number(hls.fragment_loaded_count, 1000000),
            error_count: number(hls.error_count, 1000000),
            warning_count: number(hls.warning_count, 1000000),
            error_events: Array.isArray(hls.error_events) ? hls.error_events.slice(-10).map(normalizeHlsError).filter(Boolean) : [],
            level_switch_count: number(hls.level_switch_count, 1000000),
            last_level: number(hls.last_level, 1000),
            last_fragment_duration_ms: number(hls.last_fragment_duration_ms),
            last_throughput_bps: number(hls.last_throughput_bps, 10000000000),
            last_bitrate_bps: number(hls.last_bitrate_bps, 10000000000),
            last_fragment_bytes: number(hls.last_fragment_bytes, 1000000000)
        },
        stalls: stalls.slice(-20).map(item=>({
            sequence: number(item && item.sequence, 100000),
            trigger: choice(text(item && item.trigger, 20), ['waiting', 'stalled'], ''),
            duration_ms: number(item && item.duration_ms),
            recovered: Boolean(item && item.recovered),
            classification: choice(text(item && item.classification, 50), [
                'active',
                'buffer_starvation',
                'seek_transition',
                'control_transition',
                'video_frames_not_advancing',
                'pipeline_not_advancing_with_buffer',
                'unknown'
            ], 'unknown'),
            start: normalizePlaybackEdge(item && item.start),
            end: normalizePlaybackEdge(item && item.end)
        })),
        frame_freezes: frameFreezes.slice(-10).map(item=>({
            sequence: number(item && item.sequence, 100000),
            kind: choice(text(item && item.kind, 50), [
                'buffer_starvation',
                'video_frames_not_advancing',
                'pipeline_not_advancing_with_buffer'
            ], ''),
            duration_ms: number(item && item.duration_ms),
            recovered: Boolean(item && item.recovered),
            start: normalizePlaybackEdge(item && item.start),
            end: normalizePlaybackEdge(item && item.end)
        })).filter(item=>item.kind)
    }
}

function normalizePlayback(report){
    if(
        !report ||
        typeof report !== 'object' ||
        report.schema_version !== 1 ||
        report.report_type !== 'playback' ||
        typeof report.attempt_id !== 'string' ||
        !report.attempt_id
    ){
        return null
    }

    let app = report.app && typeof report.app === 'object' ? report.app : {}
    let device = report.device && typeof report.device === 'object' ? report.device : {}
    let content = report.content && typeof report.content === 'object' ? report.content : {}
    let stream = report.stream && typeof report.stream === 'object' ? report.stream : {}
    let events = report.events && typeof report.events === 'object' ? report.events : {}
    let requests = Array.isArray(report.requests) ? report.requests : []

    return {
        schema_version: 1,
        report_type: 'playback',
        captured_at: text(report.captured_at, 40),
        attempt_id: text(report.attempt_id, 80),
        phase: text(report.phase, 30),
        outcome: text(report.outcome, 40),
        app: {
            version: text(app.version, 30),
            revision: /^(?:[a-f0-9]{7,40}|local)$/.test(text(app.revision, 41)) ? app.revision : ''
        },
        device: {
            platform: text(device.platform, 40),
            user_agent: text(device.user_agent, 300)
        },
        content: {
            id_hash: text(content.id_hash, 80),
            media_type: text(content.media_type, 30)
        },
        stream: {
            host: text(stream.host, 120),
            type: text(stream.type, 30),
            provider: text(stream.provider, 80),
            quality: text(stream.quality, 40),
            translation: text(stream.translation, 80),
            source_hash: text(stream.source_hash, 80),
            engine: choice(text(stream.engine, 30), [
                'unknown',
                'native',
                'native_hls',
                'hls.js',
                'dash.js',
                'youtube'
            ], 'unknown')
        },
        timings: normalizeNumbers(report.timings, [
            'loading_ms',
            'stopped_ms',
            'resolver_ms',
            'create_ms',
            'start_ms',
            'ready_ms',
            'loadstart_ms',
            'loadedmetadata_ms',
            'canplay_ms',
            'playing_ms'
        ]),
        events: {
            waiting_count: number(events.waiting_count, 100000),
            waiting_ms: number(events.waiting_ms),
            stalled_count: number(events.stalled_count, 100000),
            error: text(events.error, 240),
            fatal: Boolean(events.fatal)
        },
        diagnostics: normalizePlaybackDiagnostics(report.diagnostics),
        requests: requests.slice(-30).map(item=>({
            host: text(item && item.host, 120),
            duration_ms: number(item && item.duration_ms),
            outcome: text(item && item.outcome, 20),
            status: number(item && item.status, 999)
        }))
    }
}

function percentile(values, fraction){
    if(!values.length) return 0

    values = values.slice().sort((a, b)=>a - b)

    let index = Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * fraction) - 1))

    return values[index]
}

function playbackDevice(report){
    let userAgent = report.device && report.device.user_agent || ''

    if(/Hisense|VIDAA|Odin/i.test(userAgent)) return 'vidaa'
    if(/iPad|iPhone/i.test(userAgent)) return 'ios'
    if(/Macintosh/i.test(userAgent)) return 'mac'

    return report.device && report.device.platform || 'unknown'
}

function summarizePlaybackReports(reports){
    let stalls = []
    let frameFreezes = []
    let classifications = {}
    let freezeKinds = {}
    let devices = {}

    reports.forEach(report=>{
        let diagnostics = report.diagnostics || {}
        let reportStalls = Array.isArray(diagnostics.stalls) ? diagnostics.stalls : []
        let reportFreezes = Array.isArray(diagnostics.frame_freezes) ? diagnostics.frame_freezes : []
        let device = playbackDevice(report)

        stalls = stalls.concat(reportStalls)
        frameFreezes = frameFreezes.concat(reportFreezes)

        if(!devices[device]) devices[device] = {reports: 0, stalls: 0, frame_freezes: 0, fatal_errors: 0}

        devices[device].reports++
        devices[device].stalls += reportStalls.length
        devices[device].frame_freezes += reportFreezes.length
        if(report.events && report.events.fatal) devices[device].fatal_errors++
    })

    stalls.forEach(stall=>{
        let name = stall.classification || 'unknown'
        classifications[name] = (classifications[name] || 0) + 1
    })
    frameFreezes.forEach(freeze=>{
        let name = freeze.kind || 'unknown'
        freezeKinds[name] = (freezeKinds[name] || 0) + 1
    })

    let durations = stalls.map(stall=>number(stall.duration_ms))

    return {
        reports: reports.length,
        reports_with_stalls: reports.filter(report=>report.diagnostics && report.diagnostics.stalls && report.diagnostics.stalls.length).length,
        stall_count: stalls.length,
        stall_duration_ms: {
            average: durations.length ? Math.round(durations.reduce((sum, value)=>sum + value, 0) / durations.length) : 0,
            p50: percentile(durations, 0.5),
            p95: percentile(durations, 0.95),
            maximum: durations.length ? Math.max(...durations) : 0
        },
        stall_classifications: classifications,
        frame_freeze_count: frameFreezes.length,
        frame_freeze_kinds: freezeKinds,
        devices: devices
    }
}

function filterPlaybackReports(reports, filters){
    filters = filters || {}

    let since = Date.parse(filters.since || '')
    let until = Date.parse(filters.until || '')

    return reports.filter(report=>{
        let captured = Date.parse(report.captured_at || '')

        if(filters.device && playbackDevice(report) !== filters.device) return false
        if(filters.engine && (!report.stream || report.stream.engine !== filters.engine)) return false
        if(filters.host && (!report.stream || report.stream.host !== filters.host)) return false
        if(filters.source_hash && (!report.stream || report.stream.source_hash !== filters.source_hash)) return false
        if(Number.isFinite(since) && (!Number.isFinite(captured) || captured < since)) return false
        if(Number.isFinite(until) && (!Number.isFinite(captured) || captured > until)) return false

        return true
    })
}

function playbackSummary(filters){
    return summarizePlaybackReports(filterPlaybackReports(playbackHistory, filters))
}

function normalizeCard(report){
    if(
        !report ||
        typeof report !== 'object' ||
        report.schema_version !== 1 ||
        report.report_type !== 'card' ||
        typeof report.attempt_id !== 'string' ||
        !report.attempt_id
    ){
        return null
    }

    let app = report.app && typeof report.app === 'object' ? report.app : {}
    let device = report.device && typeof report.device === 'object' ? report.device : {}
    let content = report.content && typeof report.content === 'object' ? report.content : {}
    let events = report.events && typeof report.events === 'object' ? report.events : {}
    let requests = Array.isArray(report.requests) ? report.requests : []

    return {
        schema_version: 1,
        report_type: 'card',
        captured_at: text(report.captured_at, 40),
        attempt_id: text(report.attempt_id, 80),
        outcome: text(report.outcome, 40),
        app: {
            version: text(app.version, 30)
        },
        device: {
            platform: text(device.platform, 40),
            user_agent: text(device.user_agent, 300)
        },
        content: {
            id_hash: text(content.id_hash, 80),
            media_type: text(content.media_type, 30),
            source: text(content.source, 30)
        },
        timings: normalizeNumbers(report.timings, [
            'api_ms',
            'render_ms',
            'total_ms'
        ]),
        events: {
            slow: Boolean(events.slow),
            error: text(events.error, 80)
        },
        requests: requests.slice(-40).map(item=>({
            host: text(item && item.host, 120),
            kind: text(item && item.kind, 30),
            duration_ms: number(item && item.duration_ms),
            outcome: text(item && item.outcome, 20),
            status: number(item && item.status, 999)
        }))
    }
}

function normalizeNetworkBatch(report){
    if(
        !report ||
        typeof report !== 'object' ||
        report.schema_version !== 1 ||
        report.report_type !== 'network_batch' ||
        !Array.isArray(report.events)
    ){
        return null
    }

    let app = report.app && typeof report.app === 'object' ? report.app : {}
    let device = report.device && typeof report.device === 'object' ? report.device : {}
    let normalizedApp = {version: text(app.version, 30)}
    let normalizedDevice = {
        platform: text(device.platform, 40),
        user_agent: text(device.user_agent, 300)
    }

    return report.events.slice(0, 50).map(event=>{
        event = event && typeof event === 'object' ? event : {}

        return {
            schema_version: 1,
            report_type: 'network',
            captured_at: text(report.captured_at, 40),
            occurred_at: text(event.occurred_at, 40),
            request_id: text(event.request_id, 80),
            app: normalizedApp,
            device: normalizedDevice,
            host: text(event.host, 120),
            route_hash: text(event.route_hash, 20),
            kind: text(event.kind, 30),
            method: choice(text(event.method, 10), ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'], 'OTHER'),
            context: text(event.context, 30),
            outcome: choice(event.outcome, ['success', 'error', 'pending'], 'error'),
            status: number(event.status, 999),
            error_kind: choice(event.error_kind, [
                '',
                'timeout',
                'abort',
                'network',
                'access',
                'not_found',
                'retryable_http',
                'server',
                'client',
                'pending',
                'unknown'
            ], 'unknown'),
            duration_ms: number(event.duration_ms),
            retries: number(event.retries, 20),
            from_cache: Boolean(event.from_cache),
            online: event.online !== false
        }
    })
}

function normalizeStartup(report){
    if(!report || typeof report !== 'object' || report.schema_version !== 1) return null

    // attempt_id не обязателен (CI smoke-контракт и дедуп в storeStartup tolerant к отсутствию); реальный клиент шлёт всегда
    let attemptId = text(report.attempt_id, 80)

    let app = report.app && typeof report.app === 'object' ? report.app : {}
    let device = report.device && typeof report.device === 'object' ? report.device : {}
    let totals = report.totals && typeof report.totals === 'object' ? report.totals : {}
    let critical = report.critical_path && typeof report.critical_path === 'object' ? report.critical_path : {}
    let features = report.features && typeof report.features === 'object' ? report.features : {}
    let navigation = report.navigation && typeof report.navigation === 'object' ? report.navigation : {}
    let resources = report.resources && typeof report.resources === 'object' ? report.resources : {}
    let timeline = Array.isArray(report.timeline) ? report.timeline : []

    // span() отдаёт null когда метка не проставлена — в отличие от normalizeNumbers null сохраняем, в 0 не схлопываем
    let span = value=>{
        if(value === null || value === undefined) return null

        value = Number(value)

        return Number.isFinite(value) ? Math.max(0, Math.min(24 * 60 * 60 * 1000, value)) : null
    }

    return {
        schema_version: 1,
        captured_at: text(report.captured_at, 40),
        ...(attemptId ? {attempt_id: attemptId} : {}),
        app: {
            name: text(app.name, 40),
            version: text(app.version, 30)
        },
        device: {
            user_agent: text(device.user_agent, 300),
            language: text(device.language, 20),
            screen: text(device.screen, 20),
            viewport: text(device.viewport, 20),
            pixel_ratio: number(device.pixel_ratio, 10)
        },
        totals: {
            app_ready_ms: span(totals.app_ready_ms),
            ui_visible_ms: span(totals.ui_visible_ms),
            catalog_ready_ms: span(totals.catalog_ready_ms)
        },
        critical_path: {
            cache_ms: span(critical.cache_ms),
            storage_ms: span(critical.storage_ms),
            plugins_init_ms: span(critical.plugins_init_ms),
            plugins_load_ms: span(critical.plugins_load_ms),
            ui_to_catalog_ms: span(critical.ui_to_catalog_ms)
        },
        features: {
            cub_signed_in: Boolean(features.cub_signed_in),
            cub_sync_enabled: Boolean(features.cub_sync_enabled),
            plugins_use: Boolean(features.plugins_use),
            plugins_store: Boolean(features.plugins_store),
            configured_plugins: number(features.configured_plugins, 10000),
            loaded_plugins: number(features.loaded_plugins, 10000),
            failed_plugins: number(features.failed_plugins, 10000),
            geo: Boolean(features.geo),
            mirrors: Boolean(features.mirrors),
            services: Boolean(features.services),
            youtube: Boolean(features.youtube),
            iptv_mode: Boolean(features.iptv_mode)
        },
        navigation: Object.keys(navigation).length ? normalizeNumbers(navigation, [
            'dns_ms',
            'connect_ms',
            'response_ms',
            'dom_interactive_ms',
            'dom_content_loaded_ms',
            'load_event_ms'
        ]) : {},
        resources: {
            count: number(resources.count, 100000),
            transfer_bytes: number(resources.transfer_bytes),
            decoded_bytes: number(resources.decoded_bytes),
            slowest: (Array.isArray(resources.slowest) ? resources.slowest : []).slice(0, 15).map(item=>{
                if(!item || typeof item !== 'object') return null

                return {
                    name: text(item.name, 200),
                    type: text(item.type, 30),
                    duration_ms: number(item.duration_ms),
                    transfer_bytes: number(item.transfer_bytes),
                    decoded_bytes: number(item.decoded_bytes)
                }
            }).filter(Boolean)
        },
        timeline: timeline.slice(0, 100).map(item=>{
            if(!item || typeof item !== 'object') return null

            return {
                name: text(item.name, 60),
                at_ms: number(item.at_ms),
                until_next_ms: number(item.until_next_ms)
            }
        }).filter(Boolean)
    }
}

function storeStartup(report){
    let now = new Date().toISOString()
    let index = report.attempt_id ? startupHistory.findIndex(item=>item.attempt_id === report.attempt_id) : -1

    if(index >= 0){
        report.received_at = startupHistory[index].received_at
        report.updated_at = now
        startupHistory[index] = report
    }
    else{
        report.received_at = now
        report.updated_at = now
        startupHistory.push(report)
    }

    startupHistory = startupHistory.slice(-STARTUP_HISTORY_LIMIT)
    persistStartup()

    return startupHistory.length
}

function mergePlaybackReport(previous, current){
    if(!previous || !current) return current

    let previousDiagnostics = previous.diagnostics || {}
    let currentDiagnostics = current.diagnostics || {}
    let checkpoints = []

    ;(previousDiagnostics.checkpoints || []).concat(currentDiagnostics.checkpoints || []).forEach(item=>{
        let existing = checkpoints.findIndex(checkpoint=>checkpoint.at_ms === item.at_ms)

        if(existing >= 0) checkpoints[existing] = item
        else checkpoints.push(item)
    })

    currentDiagnostics.checkpoints = checkpoints.sort((a, b)=>a.at_ms - b.at_ms).slice(-120)
    current.diagnostics = currentDiagnostics

    return current
}

function storePlayback(report){
    let now = new Date().toISOString()
    let index = playbackHistory.findIndex(item=>item.attempt_id === report.attempt_id)

    if(index >= 0){
        report = mergePlaybackReport(playbackHistory[index], report)
        report.received_at = playbackHistory[index].received_at
        report.updated_at = now
        playbackHistory[index] = report
    }
    else{
        report.received_at = now
        report.updated_at = now
        playbackHistory.push(report)
    }

    playbackHistory = playbackHistory.slice(-PLAYBACK_HISTORY_LIMIT)
    persistPlayback()

    return playbackHistory.length
}

function storeCard(report){
    let now = new Date().toISOString()
    let index = cardHistory.findIndex(item=>item.attempt_id === report.attempt_id)

    if(index >= 0){
        report.received_at = cardHistory[index].received_at
        report.updated_at = now
        cardHistory[index] = report
    }
    else{
        report.received_at = now
        report.updated_at = now
        cardHistory.push(report)
    }

    cardHistory = cardHistory.slice(-CARD_HISTORY_LIMIT)
    persistCard()

    return cardHistory.length
}

function storeNetwork(events){
    let receivedAt = new Date().toISOString()

    events.forEach(event=>event.received_at = receivedAt)
    networkHistory = networkHistory.concat(events).slice(-NETWORK_HISTORY_LIMIT)
    persistNetwork()

    return networkHistory.length
}

function storeSynthetic(report){
    report.received_at = new Date().toISOString()
    syntheticHistory.push(report)
    syntheticHistory = syntheticHistory.slice(-SYNTHETIC_HISTORY_LIMIT)
    persistSynthetic()

    return syntheticHistory.length
}

function cardSummary(){
    let durations = cardHistory.map(item=>item.timings.total_ms).filter(Boolean).sort((a,b)=>a - b)
    let totalDuration = durations.reduce((total, duration)=>total + duration, 0)

    return {
        total: cardHistory.length,
        success: cardHistory.filter(item=>item.outcome === 'success').length,
        slow: cardHistory.filter(item=>item.events.slow).length,
        errors: cardHistory.filter(item=>item.outcome === 'error').length,
        cancelled: cardHistory.filter(item=>item.outcome === 'cancelled').length,
        average_ms: durations.length ? Math.round(totalDuration / durations.length) : 0,
        p50_ms: percentile(durations, 0.5),
        p95_ms: percentile(durations, 0.95)
    }
}

function networkSummary(){
    let groups = new Map()

    networkHistory.forEach(event=>{
        let key = (event.host || 'unknown') + '|' + (event.kind || 'other')
        let group = groups.get(key)

        if(!group){
            group = {
                host: event.host || 'unknown',
                kind: event.kind || 'other',
                total: 0,
                success: 0,
                errors: 0,
                pending: 0,
                retries: 0,
                durations: [],
                statuses: {},
                error_kinds: {},
                last_at: ''
            }
            groups.set(key, group)
        }

        group.total++
        group.success += event.outcome === 'success' ? 1 : 0
        group.errors += event.outcome === 'error' ? 1 : 0
        group.pending += event.outcome === 'pending' ? 1 : 0
        group.retries += event.retries
        group.durations.push(event.duration_ms)
        group.last_at = event.occurred_at || event.received_at

        if(event.status) group.statuses[event.status] = (group.statuses[event.status] || 0) + 1
        if(event.error_kind) group.error_kinds[event.error_kind] = (group.error_kinds[event.error_kind] || 0) + 1
    })

    return Array.from(groups.values()).map(group=>{
        let durations = group.durations.sort((a,b)=>a - b)
        let totalDuration = durations.reduce((total, duration)=>total + duration, 0)

        delete group.durations
        group.average_ms = durations.length ? Math.round(totalDuration / durations.length) : 0
        group.p95_ms = percentile(durations, 0.95)

        return group
    }).sort((a,b)=>b.errors - a.errors || b.p95_ms - a.p95_ms)
}

function latestSynthetic(){
    return syntheticHistory.length ? syntheticHistory[syntheticHistory.length - 1] : null
}

function collect(request, response, normalize, store){
    let size = 0
    let chunks = []
    let tooLarge = false

    request.on('data', chunk=>{
        size += chunk.length

        if(size > BODY_LIMIT){
            tooLarge = true
            chunks = []
            return
        }

        chunks.push(chunk)
    })

    request.on('end', ()=>{
        if(tooLarge) return respond(response, 413, {error: 'payload_too_large'})

        try{
            let report = normalize(JSON.parse(Buffer.concat(chunks).toString('utf8')))

            if(!report) return respond(response, 400, {error: 'invalid_report'})

            respond(response, 202, {stored: true, reports: store(report)})
        }
        catch(error){
            respond(response, 400, {error: 'invalid_json'})
        }
    })
}

function createServer(){
    return http.createServer(async (request, response)=>{
        await initialize()

        let requestUrl = new URL(request.url, 'http://metrics.local')
        let pathname = requestUrl.pathname

        if(request.method === 'GET' && (pathname === '/health' || pathname === '/health/live')){
            return respond(response, 200, {
                status: 'ok',
                uptime_seconds: Math.floor(process.uptime()),
                timestamp: new Date().toISOString()
            })
        }
        if(request.method === 'GET' && pathname === '/health/ready'){
            return respond(response, 200, {
                status: 'ready',
                storage: 'ok',
                timestamp: new Date().toISOString()
            })
        }
        if(request.method === 'GET' && pathname === '/health/dependencies'){
            let latest = latestSynthetic()

            if(!latest) return respond(response, 503, {status: 'waiting_for_first_check'})

            return respond(response, latest.outcome === 'ok' ? 200 : 503, latest)
        }
        if(request.method === 'GET' && pathname === '/metrics'){
            return respond(response, 200, startupHistory.length ? startupHistory[startupHistory.length - 1] : {status: 'waiting_for_first_report'})
        }
        if(request.method === 'GET' && pathname === '/metrics/history') return respond(response, 200, startupHistory)
        if(request.method === 'POST' && pathname === '/metrics/startup'){
            return collect(
                request,
                response,
                normalizeStartup,
                storeStartup
            )
        }
        if(request.method === 'GET' && pathname === '/metrics/playback'){
            return respond(response, 200, playbackHistory.length ? playbackHistory[playbackHistory.length - 1] : {status: 'waiting_for_first_report'})
        }
        if(request.method === 'GET' && pathname === '/metrics/playback/history') return respond(response, 200, playbackHistory)
        if(request.method === 'GET' && pathname === '/metrics/playback/summary'){
            return respond(response, 200, playbackSummary({
                device: requestUrl.searchParams.get('device') || '',
                engine: requestUrl.searchParams.get('engine') || '',
                host: requestUrl.searchParams.get('host') || '',
                source_hash: requestUrl.searchParams.get('source_hash') || '',
                since: requestUrl.searchParams.get('since') || '',
                until: requestUrl.searchParams.get('until') || ''
            }))
        }
        if(request.method === 'DELETE' && pathname === '/metrics/playback/history'){
            let cleared = playbackHistory.length

            playbackHistory = []
            persistPlayback()

            return respond(response, 200, {cleared: cleared})
        }
        if(request.method === 'POST' && pathname === '/metrics/playback'){
            return collect(request, response, normalizePlayback, storePlayback)
        }
        if(request.method === 'GET' && pathname === '/metrics/card'){
            return respond(response, 200, cardHistory.length ? cardHistory[cardHistory.length - 1] : {status: 'waiting_for_first_report'})
        }
        if(request.method === 'GET' && pathname === '/metrics/card/history') return respond(response, 200, cardHistory)
        if(request.method === 'GET' && pathname === '/metrics/card/summary') return respond(response, 200, cardSummary())
        if(request.method === 'DELETE' && pathname === '/metrics/card/history'){
            let cleared = cardHistory.length

            cardHistory = []
            persistCard()

            return respond(response, 200, {cleared: cleared})
        }
        if(request.method === 'POST' && pathname === '/metrics/card'){
            return collect(request, response, normalizeCard, storeCard)
        }
        if(request.method === 'GET' && pathname === '/metrics/network'){
            return respond(response, 200, networkHistory.length ? networkHistory[networkHistory.length - 1] : {status: 'waiting_for_first_report'})
        }
        if(request.method === 'GET' && pathname === '/metrics/network/history') return respond(response, 200, networkHistory)
        if(request.method === 'GET' && pathname === '/metrics/network/summary') return respond(response, 200, networkSummary())
        if(request.method === 'DELETE' && pathname === '/metrics/network/history'){
            let cleared = networkHistory.length

            networkHistory = []
            persistNetwork()

            return respond(response, 200, {cleared})
        }
        if(request.method === 'POST' && pathname === '/metrics/network'){
            return collect(request, response, normalizeNetworkBatch, storeNetwork)
        }
        if(request.method === 'GET' && pathname === '/metrics/synthetic'){
            return respond(response, 200, latestSynthetic() || {status: 'waiting_for_first_check'})
        }
        if(request.method === 'GET' && pathname === '/metrics/synthetic/history') return respond(response, 200, syntheticHistory)
        if(request.method === 'DELETE' && pathname === '/metrics/synthetic/history'){
            let cleared = syntheticHistory.length

            syntheticHistory = []
            persistSynthetic()

            return respond(response, 200, {cleared})
        }
        if(request.method === 'POST' && pathname === '/metrics/synthetic/run'){
            if(!syntheticMonitor?.enabled) return respond(response, 503, {error: 'synthetic_monitoring_disabled'})

            let result = await syntheticMonitor.run()

            return respond(response, 200, result)
        }

        respond(response, 404, {error: 'not_found'})
    })
}

function start(){
    let server = createServer()
    let shutdown = ()=>{
        syntheticMonitor?.stop()
        server.close(()=>process.exit(0))
    }

    syntheticMonitor = createSyntheticMonitor({
        enabled: process.env.SYNTHETIC_MONITORING_ENABLED !== 'false',
        interval: process.env.SYNTHETIC_INTERVAL_MS,
        timeout: process.env.SYNTHETIC_TIMEOUT_MS,
        dnsTargets: process.env.SYNTHETIC_DNS_TARGETS,
        httpTargets: process.env.SYNTHETIC_HTTP_TARGETS,
        onResult: storeSynthetic
    })

    initialize().then(()=>syntheticMonitor.start())

    server.listen(PORT, '0.0.0.0', ()=>{
        console.log(`Metrics collector listening on port ${PORT}`)
    })

    process.on('SIGTERM', shutdown)
    process.on('SIGINT', shutdown)

    return server
}

if(require.main === module) start()

module.exports = {
    createServer,
    normalizePlayback,
    normalizeCard,
    normalizeNetworkBatch,
    normalizeStartup,
    networkSummary,
    summarizePlaybackReports,
    playbackSummary,
    filterPlaybackReports,
    mergePlaybackReport
}
