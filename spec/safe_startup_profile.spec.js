import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const libs = fs.readFileSync(new URL('../src/services/libs.js', import.meta.url), 'utf8')
const nginx = fs.readFileSync(new URL('../deploy/nginx.conf', import.meta.url), 'utf8')
const index = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
const runtimeScript = fileURLToPath(new URL('../deploy/40-runtime-config.sh', import.meta.url))
const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8')
const tmdb = fs.readFileSync(new URL('../src/core/api/sources/tmdb.js', import.meta.url), 'utf8')
const cub = fs.readFileSync(new URL('../src/core/api/sources/cub.js', import.meta.url), 'utf8')
const main = fs.readFileSync(new URL('../src/components/main.js', import.meta.url), 'utf8')
const startupMetrics = fs.readFileSync(new URL('../src/utils/startup_metrics.js', import.meta.url), 'utf8')
const metricsServer = fs.readFileSync(new URL('../metrics/server.js', import.meta.url), 'utf8')

function generateRuntimeConfig(environment = {}) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lampa-runtime-'))
    const output = path.join(directory, 'runtime-config.js')
    const result = spawnSync('sh', [runtimeScript], {
        env: {
            ...process.env,
            LAMPA_RUNTIME_CONFIG_PATH: output,
            ...environment
        }
    })

    expect(result.status).toBe(0)

    const config = fs.readFileSync(output, 'utf8')
    fs.rmSync(directory, {recursive: true})

    return config
}

describe('safe startup profile', () => {
    it('keeps hls eager and defers dash/qrcode to first use', () => {
        expect(libs).toContain("Utils.vendorUrl('hls/hls.js')")
        expect(libs).not.toContain('dash/dash.js')
        expect(libs).not.toContain('qrcode/qrcode.js')

        const video = fs.readFileSync(new URL('../src/interaction/player/video.js', import.meta.url), 'utf8')
        expect(video).toContain("Utils.ensureLib('dash/dash.js'")
    })

    it('keeps VIDAA profiles opt-in across static and container builds', ()=>{
        const standalone=fs.readFileSync(new URL('../public/runtime-config.js', import.meta.url),'utf8')
        const defaults=generateRuntimeConfig()
        const enabled=generateRuntimeConfig({LAMPA_VIDAA_4K_ENABLED:'true',LAMPA_VIDAA_BUFFER_ENABLED:'true',LAMPA_VIDAA_RECOVERY_ENABLED:'true'})
        for(const name of ['vidaa4kEnabled','vidaaBufferEnabled','vidaaRecoveryEnabled']){
            expect(standalone).toContain(name+': false')
            expect(defaults).toContain(name+': false')
            expect(enabled).toContain(name+': true')
        }
    })

    it('loads Shots only when runtime configuration enables it', () => {
        expect(libs).toContain('CustomConfig.shotsEnabled')
        expect(libs).toContain('/plugin/shots')
    })

    it('contains no legacy YouTube iframe api in any shipped template (module removed)', () => {
        for(const path of ['public/index.html', 'index/tizen/index.html', 'index/webos/index.html', 'index/github/index.html']){
            expect(fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8')).not.toContain('iframe_api')
        }
        expect(fs.existsSync(new URL('../src/interaction/youtube.js', import.meta.url))).toBe(false)
        expect(fs.existsSync(new URL('../src/interaction/player/youtube.js', import.meta.url))).toBe(false)
        expect(fs.existsSync(new URL('../public/youtube.html', import.meta.url))).toBe(false)
    })

    it('enables gzip for text assets', () => {
        expect(nginx).toContain('gzip on;')
        expect(nginx).toContain('application/javascript')
    })

    it('disables optional runtime features by default', () => {
        const config = generateRuntimeConfig()

        expect(config).toContain('cubTelemetryEnabled: false')
        expect(config).toContain('cubAchievementsEnabled: false')
        for(const key of ['cubFriendsEnabled','cubPresenceEnabled','externalTorrentAudioEnabled','playerSuspendOnScreensaverEnabled']) expect(config).toContain(key + ': false')
        expect(config).toContain('builtinAdsEnabled: false')
        expect(config).toContain('kinopoiskEnabled: false')
        expect(config).toContain('shotsEnabled: false')
        expect(config).toContain('servicesPluginsEnabled: false')
        expect(config).toContain('trailersEnabled: false')
        expect(config).toContain('seasonalEventsEnabled: false')
        expect(config).toContain('postPlaybackReactionsEnabled: false')
        expect(config).toContain('cubWatchHistoryEnabled: true')
        expect(config).toContain('contentFilteringEnabled: false')
        expect(config).toContain('playbackMetricsEnabled: true')
        expect(config).toContain('cardMetricsEnabled: true')
        expect(config).toContain('networkMetricsEnabled: true')
        expect(config).toContain('progressiveCardEnabled: true')
        expect(config).toContain('fastStartupEnabled: true')
        expect(config).toContain("region: 'auto'")
    })

    it('emits a sanitized lowercase LAMPA_REGION string', ()=>{
        expect(generateRuntimeConfig({LAMPA_REGION: 'FI'})).toContain("region: 'fi'")
        expect(generateRuntimeConfig({LAMPA_REGION: ''})).toContain("region: 'auto'")
        expect(generateRuntimeConfig({LAMPA_REGION: "x';evil()"})).not.toContain('evil()')
        expect(generateRuntimeConfig({LAMPA_REGION: "x';evil()"})).toContain("region: 'xevil'")
    })

    it('can restore optional runtime features without rebuilding', () => {
        const config = generateRuntimeConfig({
            LAMPA_CUB_TELEMETRY_ENABLED: 'true',
            LAMPA_CUB_ACHIEVEMENTS_ENABLED: 'true',
            LAMPA_CUB_FRIENDS_ENABLED: 'true',
            LAMPA_CUB_PRESENCE_ENABLED: 'true',
            LAMPA_KINOPOISK_ENABLED: 'true',
            LAMPA_EXTERNAL_TORRENT_AUDIO_ENABLED: 'true',
            LAMPA_PLAYER_SUSPEND_ON_SCREENSAVER_ENABLED: 'true',
            LAMPA_BUILTIN_ADS_ENABLED: '1',
            LAMPA_SHOTS_ENABLED: 'on',
            LAMPA_SERVICES_PLUGINS_ENABLED: 'true',
            LAMPA_TRAILERS_ENABLED: 'true',
            LAMPA_SEASONAL_EVENTS_ENABLED: 'true',
            LAMPA_POST_PLAYBACK_REACTIONS_ENABLED: 'true',
            LAMPA_CUB_WATCH_HISTORY_ENABLED: 'false',
            LAMPA_CONTENT_FILTERING_ENABLED: 'true',
            LAMPA_PLAYBACK_METRICS_ENABLED: 'false',
            LAMPA_CARD_METRICS_ENABLED: 'false',
            LAMPA_NETWORK_METRICS_ENABLED: 'false',
            LAMPA_PROGRESSIVE_CARD_ENABLED: 'false',
            LAMPA_FAST_STARTUP_ENABLED: 'false'
        })

        expect(config).toContain('cubTelemetryEnabled: true')
        expect(config).toContain('cubAchievementsEnabled: true')
        for(const key of ['cubFriendsEnabled','cubPresenceEnabled','externalTorrentAudioEnabled','playerSuspendOnScreensaverEnabled']) expect(config).toContain(key + ': true')
        expect(config).toContain('builtinAdsEnabled: true')
        expect(config).toContain('kinopoiskEnabled: true')
        expect(config).toContain('shotsEnabled: true')
        expect(config).toContain('servicesPluginsEnabled: true')
        expect(config).toContain('trailersEnabled: true')
        expect(config).toContain('seasonalEventsEnabled: true')
        expect(config).toContain('postPlaybackReactionsEnabled: true')
        expect(config).toContain('cubWatchHistoryEnabled: false')
        expect(config).toContain('contentFilteringEnabled: true')
        expect(config).toContain('playbackMetricsEnabled: false')
        expect(config).toContain('cardMetricsEnabled: false')
        expect(config).toContain('networkMetricsEnabled: false')
        expect(config).toContain('progressiveCardEnabled: false')
        expect(config).toContain('fastStartupEnabled: false')
    })

    it('does not infer consent for CUB achievements from either flag alone', () => {
        expect(generateRuntimeConfig({LAMPA_CUB_TELEMETRY_ENABLED:'false', LAMPA_CUB_ACHIEVEMENTS_ENABLED:'true'})).toContain('cubAchievementsEnabled: false')
        expect(generateRuntimeConfig({LAMPA_CUB_TELEMETRY_ENABLED:'true', LAMPA_CUB_ACHIEVEMENTS_ENABLED:'false'})).toContain('cubAchievementsEnabled: false')
    })

    it('removes artificial startup waits and limits the first catalog batch', ()=>{
        expect(app).toContain('if(CustomConfig.fastStartupEnabled) loadLang()')
        expect(app).toContain('if(CustomConfig.fastStartupEnabled) reveal()')
        expect(tmdb).toContain('CustomConfig.fastStartupEnabled ? 3 : 6')
        expect(cub).toContain('CustomConfig.fastStartupEnabled ? 3 : 6')
    })

    it('measures when the first catalog rows are actually rendered', ()=>{
        expect(main).toContain('StartupMetrics.catalogReady()')
        expect(startupMetrics).toContain("name: 'Catalog ready'")
        expect(startupMetrics).toContain('catalog_ready_ms:')
        expect(metricsServer).toContain("startupHistory.findIndex(item=>item.attempt_id === report.attempt_id)")
    })
})
