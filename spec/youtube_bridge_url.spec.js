import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Subscribe from '../src/utils/subscribe'

// Аудит 2027-01 3.5: форк кладёт мост в public/youtube.html, но createFrame всегда
// грузил удалённый Manifest.github_lampa. На http(s)-origin мост берём локально,
// как в services/libs.js (file:// и расширения — исключение, там своего пути нет).
describe('youtube bridge url local-first (аудит 2027-01 3.5)', ()=>{
    function load(location){
        const created = []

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
            window: {addEventListener: ()=>{}, location},
            document: {createElement: ()=>new FakeFrame()},
            Manifest: {github_lampa: 'https://yumata.github.io/lampa/'},
            setInterval: ()=>0, clearInterval: ()=>{},
            setTimeout: ()=>0, clearTimeout: ()=>{},
        })

        let video
        YouTube(v=>{ video = v })
        video.src = 'https://youtube.com/watch?v=test'
        video.load()

        return created[0].src
    }

    it('uses the local bridge on an http(s) origin', ()=>{
        const src = load({protocol: 'https:', href: 'https://lampa.example/index.html'})
        expect(src.startsWith('./youtube.html')).toBe(true)
        expect(src).toMatch(/[?&]bridgeId=yt_/)
        expect(src).toContain('&videoId=test')
    })

    it('keeps the remote bridge on file: origin (widgets)', ()=>{
        const src = load({protocol: 'file:', href: 'file:///opt/lampa/index.html'})
        expect(src.startsWith('https://yumata.github.io/lampa/youtube.html')).toBe(true)
        expect(src).toMatch(/[?&]bridgeId=yt_/)
        expect(src).toContain('&videoId=test')
    })

    it('keeps the remote bridge in chrome-extension pages', ()=>{
        const src = load({protocol: 'chrome-extension:', href: 'chrome-extension://abc/index.html'})
        expect(src.startsWith('https://yumata.github.io/lampa/youtube.html')).toBe(true)
    })
})
