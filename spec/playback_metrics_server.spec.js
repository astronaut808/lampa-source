import {describe, expect, it} from 'vitest'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

const serverPath = fileURLToPath(new URL('../metrics/server.js', import.meta.url))
const require = createRequire(import.meta.url)
const {
    filterPlaybackReports,
    mergePlaybackReport,
    normalizePlayback,
    normalizeStartup
} = require(serverPath)

function report(overrides){
    return Object.assign({
        schema_version: 1,
        report_type: 'playback',
        captured_at: '2026-09-20T16:22:00.000Z',
        attempt_id: 'attempt-1',
        phase: 'player',
        outcome: 'playing',
        app: {version: '3.3.4'},
        device: {platform: 'noname', user_agent: 'Hisense VIDAA Odin'},
        content: {id_hash: 'content', media_type: 'movie'},
        stream: {
            host: '192.168.1.101:9118',
            type: 'hls',
            provider: 'lampac',
            quality: '1080p',
            translation: 'voice',
            source_hash: 'abc123',
            engine: 'native_hls'
        },
        timings: {},
        events: {},
        diagnostics: {
            checkpoints: [],
            control_events: [],
            recent_samples: [],
            stalls: [],
            frame_freezes: []
        },
        requests: []
    }, overrides || {})
}

describe('playback metrics server contract', ()=>{
    it('keeps diagnostic allow-list fields and strips raw URLs', ()=>{
        let input = report({
            stream: Object.assign({}, report().stream, {secret_url: 'https://example.test/video?token=secret'}),
            diagnostics: {
                checkpoints: [{at_ms: 30000, interval_ms: 29000, media_time_ms: 40000, media_advance_ms: 29000}],
                control_events: [{at_ms: 20, category: 'command', name: 'load', reason: 'source', secret_url: 'https://example.test/?token=secret'}],
                recent_samples: [{at_ms: 1000, presentation_supported: true, presented_frames: 25}],
                stalls: [],
                frame_freezes: [],
                hls: {fragment_loaded_count: 4, last_fragment_bytes: 1024}
            }
        })
        let normalized = normalizePlayback(input)

        expect(normalized.stream.engine).toBe('native_hls')
        expect(normalized.stream.source_hash).toBe('abc123')
        expect(normalized.diagnostics.checkpoints[0].media_advance_ms).toBe(29000)
        expect(normalized.diagnostics.control_events[0].name).toBe('load')
        expect(normalized.diagnostics.recent_samples[0].presented_frames).toBe(25)
        expect(normalized.diagnostics.hls.fragment_loaded_count).toBe(4)
        expect(JSON.stringify(normalized)).not.toContain('token=secret')
    })

    it('bounds HLS snapshots and accepts only safe values and available clock data', ()=>{
        const input = report({diagnostics:{
            hls:{warning_count:11,error_events:Array.from({length:11},(_,at_ms)=>({
                at_ms, details:'bufferStalledError', fatal:false, media_time_ms:10000, buffer_ahead_ms:500,
                gap_ms:200, ready_state:2, paused:false, seeking:false, control_active:true, url:'secret'
            }))},
            vidaa:{smoothness:{clock_stops:2,max_clock_stop_ms:1000}}
        }})
        const normalized = normalizePlayback(input).diagnostics
        expect(normalized.hls.error_events).toHaveLength(10)
        expect(normalized.hls.error_events[0]).toEqual({
            at_ms:1, details:'bufferStalledError', fatal:false, media_time_ms:10000, buffer_ahead_ms:500,
            gap_ms:200, ready_state:2, paused:false, seeking:false, control_active:true
        })
        expect(normalized.vidaa.smoothness).toMatchObject({clock_stops:2,max_clock_stop_ms:1000})
        input.diagnostics.hls.error_events = [{fatal:false,details:'https://secret',ready_state:9,paused:'true',gap_ms:-1}]
        input.diagnostics.vidaa.smoothness.clock_stops = '2'
        const invalid = normalizePlayback(input).diagnostics
        expect(invalid.hls.error_events).toEqual([{at_ms:0, details:'',fatal:false}])
        expect(invalid.vidaa.smoothness).toMatchObject({clock_stops:null,max_clock_stop_ms:null})
    })

    it('preserves measured zero and unavailable VIDAA values without storing arbitrary fields', ()=>{
        const input = report({
            app: {revision:'19c0ba7f'},
            diagnostics: {vidaa: {
                mode:'fixed', buffer:true, recovery:false, recoveries:1,
                smoothness:{fps:24.1, source:'presented', dropped:0, gaps:null, max_gap_ms:null, url:'secret'}
            }}
        })
        const normalized = normalizePlayback(input)
        expect(normalized.app.revision).toBe('19c0ba7f')
        expect(normalized.diagnostics.vidaa).toEqual({
            mode:'fixed', buffer:true, recovery:false, recoveries:1,
            smoothness:{fps:24.1, source:'presented', dropped:0, gaps:null, max_gap_ms:null, delayed_callbacks:0, late_ticks:null, max_tick_lag_ms:null, clock_stops:null, max_clock_stop_ms:null}
        })
        input.app.revision = 'https://secret'
        input.diagnostics.vidaa.smoothness = {fps:2000, source:'quality', dropped:'0', gaps:-1}
        const invalid = normalizePlayback(input)
        expect(invalid.app.revision).toBe('')
        expect(invalid.diagnostics.vidaa.smoothness).toMatchObject({fps:null, source:'', dropped:null, gaps:null})
        expect(normalizePlayback(report()).diagnostics.vidaa).toBeUndefined()
    })

    it('merges heartbeat checkpoints by attempt while keeping a bounded timeline', ()=>{
        let previous = normalizePlayback(report({
            diagnostics: Object.assign({}, report().diagnostics, {
                checkpoints: Array.from({length: 120}, (_, index)=>({at_ms: index * 30000}))
            })
        }))
        let current = normalizePlayback(report({
            diagnostics: Object.assign({}, report().diagnostics, {
                checkpoints: [{at_ms: 120 * 30000, media_time_ms: 4000000}]
            })
        }))
        let merged = mergePlaybackReport(previous, current)

        expect(merged.diagnostics.checkpoints).toHaveLength(120)
        expect(merged.diagnostics.checkpoints[0].at_ms).toBe(30000)
        expect(merged.diagnostics.checkpoints.at(-1).media_time_ms).toBe(4000000)
    })

    it('preserves numeric segment rates only',()=>{
        const hls={last_throughput_bps:48000000,last_bitrate_bps:6000000,url:'private'}
        const normalized=normalizePlayback(report({diagnostics:{hls}})).diagnostics.hls
        expect(normalized).toMatchObject({last_throughput_bps:48000000,last_bitrate_bps:6000000})
        expect(normalized).not.toHaveProperty('url')
    })

    it('filters summaries by device, engine, host, source and time', ()=>{
        let reports = [
            normalizePlayback(report()),
            normalizePlayback(report({
                captured_at: '2026-09-20T17:22:00.000Z',
                attempt_id: 'attempt-2',
                device: {platform: 'apple', user_agent: 'Safari Macintosh'},
                stream: Object.assign({}, report().stream, {engine: 'hls.js', source_hash: 'other'})
            }))
        ]

        expect(filterPlaybackReports(reports, {device: 'vidaa'})).toHaveLength(1)
        expect(filterPlaybackReports(reports, {engine: 'hls.js'})).toHaveLength(1)
        expect(filterPlaybackReports(reports, {host: '192.168.1.101:9118'})).toHaveLength(2)
        expect(filterPlaybackReports(reports, {source_hash: 'abc123'})).toHaveLength(1)
        expect(filterPlaybackReports(reports, {since: '2026-09-20T17:00:00.000Z'})).toHaveLength(1)
    })
})

function startupReport(overrides){
    return Object.assign({
        schema_version: 1,
        attempt_id: 'attempt-1',
        captured_at: '2026-12-30T16:00:00.000Z',
        app: {name: 'Astronaut Lampa', version: '3.5.8'},
        device: {user_agent: 'Hisense VIDAA', language: 'ru', screen: '1920x1080', viewport: '1920x1080', pixel_ratio: 1},
        totals: {app_ready_ms: 1000, ui_visible_ms: 1200, catalog_ready_ms: null},
        critical_path: {cache_ms: 200, storage_ms: 100, plugins_init_ms: 50, plugins_load_ms: 60, ui_to_catalog_ms: null},
        features: {cub_signed_in: true, cub_sync_enabled: false, plugins_use: true, plugins_store: true, configured_plugins: 2, loaded_plugins: 2, failed_plugins: 0, geo: false, mirrors: true, services: true, youtube: true, iptv_mode: false},
        navigation: {dns_ms: 10, connect_ms: 20, response_ms: 30, dom_interactive_ms: 400, dom_content_loaded_ms: 500, load_event_ms: 600},
        resources: {count: 5, transfer_bytes: 1000, decoded_bytes: 2000, slowest: [{name: 'app.js', type: 'script', duration_ms: 300, transfer_bytes: 900, decoded_bytes: 1800}]},
        timeline: [{name: 'UI visible', at_ms: 1200, until_next_ms: 0}]
    }, overrides || {})
}

describe('startup metrics server contract', ()=>{
    it('passes a legitimate startup report through unchanged', ()=>{
        let input = startupReport()
        expect(normalizeStartup(input)).toEqual(input)
    })

    it('drops unknown keys instead of storing the raw payload', ()=>{
        let input = startupReport({
            raw_secret: 'x'.repeat(50000),
            extra: 'ignore me',
            app: {name: 'Astronaut Lampa', version: '3.5.8', secret_token: 'abc'},
            device: {user_agent: 'Hisense VIDAA', language: 'ru', screen: '1920x1080', viewport: '1920x1080', pixel_ratio: 1, ip: '10.0.0.5'}
        })

        let normalized = normalizeStartup(input)

        expect(normalized).not.toHaveProperty('raw_secret')
        expect(normalized).not.toHaveProperty('extra')
        expect(normalized.app).not.toHaveProperty('secret_token')
        expect(normalized.device).not.toHaveProperty('ip')
        expect(JSON.stringify(normalized).length).toBeLessThan(2000)
        expect(Object.keys(normalized).sort()).toEqual(
            ['app','attempt_id','captured_at','critical_path','device','features','navigation','resources','schema_version','timeline','totals'].sort()
        )
    })

    it('rejects malformed startup reports', ()=>{
        expect(normalizeStartup(null)).toBe(null)
        expect(normalizeStartup({schema_version: 2, attempt_id: 'a'})).toBe(null)
        expect(normalizeStartup({schema_version: 3})).toBe(null)
    })

    // CI smoke-kонтракт: POST '{"schema_version":1,"totals":{"ui_visible_ms":1234}}' без attempt_id должен проходить
    // ingest (до-мержовое verbatim-поведение); attempt_id — опциональное allowlist-поле, а не обязательный gate
    it('accepts the CI smoke payload with no attempt_id and returns an object storeStartup can take', ()=>{
        let input = {schema_version: 1, totals: {ui_visible_ms: 1234}}
        let normalized = normalizeStartup(input)

        expect(normalized).not.toBe(null)
        expect(normalized).toBeInstanceOf(Object)
        expect(normalized).not.toHaveProperty('attempt_id')
        expect(normalized.schema_version).toBe(1)
        expect(normalized.totals.ui_visible_ms).toBe(1234)
    })
})
