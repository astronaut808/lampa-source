import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Subscribe from '../src/utils/subscribe'

// Аудит 2027-01 3.11: orsay.js — fallthrough из case 6 в case 7, сломанный decode
// languageNumToStr (substring(2,2)/substring(4,2)) и мёртвые isHls/offset_time.
describe('orsay video player (аудит 2027-01 3.11)', ()=>{
    function setup(){
        const logs = []

        const api = {
            0: {},
            find: ()=>api, text: ()=>api, addClass: ()=>api, removeClass: ()=>api,
            toggleClass: ()=>api, append: ()=>api, empty: ()=>api, remove: ()=>api,
        }

        const av = {
            init: vi.fn(),
            setPlayerPluginObject: ()=>({Execute: vi.fn()}),
            open: vi.fn(()=>true),
            getTotalNumOfStreamID: ()=>1,
            getStreamExtraData: ()=>'{}',
            getStreamLanguageInfo: ()=>7368556, // 'pol' вне словаря lang — идёт через hex-decode
        }

        const Orsay = loadBrowserModule('src/interaction/player/video/orsay.js', {
            $: ()=>api,
            Subscribe,
            console: {log: (...a)=>logs.push(a.join(' ')), error: vi.fn(), warn: vi.fn()},
            webapis: {avplay: {getAVPlay: (cb)=>cb(av)}},
        })

        let video
        Orsay(v=>{ video = v })
        video.src = 'https://example.invalid/stream.m3u8'

        return {video, av, logs}
    }

    it('decodes numeric language ids to 3-letter codes', ()=>{
        const {video} = setup()
        expect(video.audioTracks[0].language).toBe('pol')
    })

    it('falls back to unknown-language for empty ids', ()=>{
        const {video, av} = setup()
        av.getStreamLanguageInfo = ()=>0
        expect(video.textTracks[0].language).toBe('Неизвестный')
    })

    // Внешнее ревью 2027-01: 2-буквенный код (4 hex цифры) оставлял хвостовой \0 из fromCharCode(NaN)
    it('decodes 4-hex-digit (2-letter) codes without a trailing NUL', ()=>{
        const {video, av} = setup()
        av.getStreamLanguageInfo = ()=>0x7275 // 'ru'
        expect(video.textTracks[0].language).toBe('ru')
    })

    it('keeps the COMPONENT suffix on hls urls (dead isHls removal guard)', ()=>{
        const {video, av} = setup()
        video.load()
        expect(av.open).toHaveBeenCalledWith('https://example.invalid/stream.m3u8|COMPONENT=HLS')
    })

    it('does not fall through from RENDER_ERROR into RENDERING_START', ()=>{
        const {video, av, logs} = setup()
        const errors = []
        video.addEventListener('error', (d)=>errors.push(d.error))

        av.onEvent(6, "100")

        expect(errors).toEqual(['[orsay native player: CUSTOM_ERROR]'])
        expect(logs.some(l => l.includes('RENDERING_START'))).toBe(false)
    })
})
