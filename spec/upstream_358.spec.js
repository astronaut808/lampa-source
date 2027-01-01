import {describe, expect, it} from 'vitest'
import fs from 'node:fs'

const manifest = fs.readFileSync(new URL('../src/core/manifest.js', import.meta.url), 'utf8')
const player = fs.readFileSync(new URL('../src/interaction/player.js', import.meta.url), 'utf8')
const panel = fs.readFileSync(new URL('../src/interaction/player/panel.js', import.meta.url), 'utf8')
const params = fs.readFileSync(new URL('../src/interaction/settings/params.js', import.meta.url), 'utf8')
const torrent = fs.readFileSync(new URL('../src/interaction/torrent.js', import.meta.url), 'utf8')
const torserver = fs.readFileSync(new URL('../src/interaction/torserver.js', import.meta.url), 'utf8')
const socket = fs.readFileSync(new URL('../src/core/socket.js', import.meta.url), 'utf8')
const accountTimeline = fs.readFileSync(new URL('../src/core/account/timeline.js', import.meta.url), 'utf8')
const storage = fs.readFileSync(new URL('../src/core/storage/storage.js', import.meta.url), 'utf8')
const storageCloud = fs.readFileSync(new URL('../src/core/storage/cloud.js', import.meta.url), 'utf8')
const storageWorkers = fs.readFileSync(new URL('../src/core/storage/workers.js', import.meta.url), 'utf8')
const metric = fs.readFileSync(new URL('../src/services/metric.js', import.meta.url), 'utf8')

describe('upstream integration', ()=>{
    it('reports the upstream application and stylesheet version', ()=>{
        expect(manifest).toContain("css_version: '3.5.8'")
        expect(manifest).toContain("app_version: '3.5.8'")
    })

    it('uses the public player volume API', ()=>{
        expect(panel).toContain('Video.volume($(this).val())')
        expect(panel).not.toContain('Video.changeVolume($(this).val())')
    })

    it('keeps TorrServer timecode synchronization opt-in', ()=>{
        expect(params).toContain("trigger('torrserver_tracktimecode', false)")
        expect(torrent).toContain("Storage.field('torrserver_tracktimecode')")
        expect(torserver).toContain('viewedSet')
    })

    it('does not retain full playback objects or stream URLs in logs', ()=>{
        expect(player).not.toContain("console.log('Player','play data', data)")
        expect(player).not.toContain("console.log('Player','item url', data.url)")
        expect(player).not.toContain("console.log('Player','play url', data.url)")
        expect(player).not.toContain("console.log('Player','quality selected url', quality_url)")
    })

    it('keeps CUB synchronization while the custom telemetry switch stays authoritative', ()=>{
        expect(socket).toContain("listener.send('send',{method, data})")
        expect(accountTimeline).toContain("if(e.method == 'timeline') send(e.data)")
        expect(accountTimeline).toContain("Api.load('timeline/update'")
        expect(storage).toContain("if(e.method == 'storage' && !e.data.params.saved)") // upstream 3.5.8: profile sync skips self-saved writes
        // upstream 3.5.8: storage sync moved from Api.load('storage/update') into Cloud (profile-aware batching)
        expect(storage).toContain('Cloud.save(params.profile || Permit.profile.id, params)')
        expect(storageCloud).toContain("/api/storage/' + path")
        expect(storageCloud).toContain("json: JSON.stringify(")
        expect(storageWorkers).toContain('this.send_timers = {}')
        expect(storageWorkers).toContain('this.send_rate   = { count: 0, reset: 0 }')
        expect(metric.match(/if\(!CustomConfig\.cubTelemetryEnabled\) return/g)).toHaveLength(3)
    })
})
