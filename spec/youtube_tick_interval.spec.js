import {describe, expect, it, vi} from 'vitest'
import fs from 'node:fs'
import {loadBrowserModule} from './helpers/browser_module'
import Subscribe from '../src/utils/subscribe'

// Аудит 2027-01 №4: timeupdate-тик в player/youtube.js и тик моста в public/youtube.html
// должны быть 250мс и синхронизированы друг с другом (100мс — лишняя нагрузка на IPC/LAN-поток).
describe('youtube tick interval sync (аудит 2027-01 4)', ()=>{
    it('starts the timeupdate poll at 250ms after the bridge reports ready', ()=>{
        let created = []

        const intervals = []
        const messages = []

        const api = {
            0: {},
            find: ()=>api, text: ()=>api, addClass: ()=>api, removeClass: ()=>api,
            append: ()=>api, empty: ()=>api, remove: ()=>api,
        }

        class FakeFrame{
            constructor(){ created.push(this); this.style = {} }
            setAttribute(){}
        }

        const YouTube = loadBrowserModule('src/interaction/player/youtube.js', {
            $: ()=>api,
            Lang: {translate: x=>x},
            Subscribe,
            console: {log: vi.fn(), error: vi.fn(), warn: vi.fn()},
            window: {addEventListener: (name, fn)=>{ if(name === 'message') messages.push(fn) }, location: {protocol: 'https:', href: 'https://lampa.example/'}},
            document: {createElement: ()=>new FakeFrame()},
            Manifest: {github_lampa: 'https://example.invalid/'},
            setInterval: (fn, ms)=>{ intervals.push({fn, ms}); return intervals.length },
            clearInterval: ()=>{},
            setTimeout: ()=>0,
            clearTimeout: ()=>{},
        })

        let video
        YouTube(v=>{ video = v })
        video.src = 'https://youtube.com/watch?v=test'
        video.load()

        const bridgeId = created[0].src.match(/bridgeId=([^&]+)/)[1]
        const onMessage = messages[0]

        const ticks = []
        video.addEventListener('timeupdate', ()=>ticks.push(1))

        onMessage({data: {bridgeId, type: 'ready'}})

        expect(intervals).toHaveLength(1)
        expect(intervals[0].ms).toBe(250)

        // сам тик продолжает слать timeupdate только когда плеер не на паузе
        intervals[0].fn()
        expect(ticks).toHaveLength(1)

        onMessage({data: {bridgeId, type: 'stateChange', data: {state: 2}}})
        intervals[0].fn()
        expect(ticks).toHaveLength(1)
    })

    it('bridge tick in public/youtube.html matches the player interval', ()=>{
        const html = fs.readFileSync(new URL('../public/youtube.html', import.meta.url), 'utf8')
        const js = fs.readFileSync(new URL('../src/interaction/player/youtube.js', import.meta.url), 'utf8')

        expect(html).toContain('setInterval(tick, 250)')
        expect(html).toContain('sync with player/youtube.js')
        expect(js).toContain('sync with public/youtube.html')
        expect(js).not.toMatch(/setInterval\([^)]*\}, 100\)/)
        expect(html).not.toMatch(/setInterval\(tick, 100\)/)
    })
})
