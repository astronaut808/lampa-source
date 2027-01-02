import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Subscribe from '../src/utils/subscribe'

// Аудит 2027-01 3.2a: waitFrame в player/youtube.js пере-вооружал таймер на 50мс
// без лимита — если мост (bridgeReady) так и не загрузился (github.io недоступен),
// 20Hz-цикл жил всю сессию, а пользователь видел чёрную пустоту без ошибки.
describe('youtube bridge wait cap (аудит 2027-01 3.2a)', ()=>{
    function setup(){
        const created = []
        const messages = []
        const timeouts = []

        const calls = {find: [], text: [], addClass: [], removeClass: []}

        const api = {
            0: {},
            find: (sel)=>{ calls.find.push(sel); return api },
            text: (t)=>{ calls.text.push(t); return api },
            addClass: (c)=>{ calls.addClass.push(c); return api },
            removeClass: (c)=>{ calls.removeClass.push(c); return api },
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
            window: {addEventListener: (name, fn)=>{ if(name === 'message') messages.push(fn) }, location: {protocol: 'http:', href: 'http://localhost:8080/'}},
            document: {createElement: ()=>new FakeFrame()},
            Manifest: {github_lampa: 'https://yumata.github.io/lampa/'},
            setInterval: ()=>0,
            clearInterval: ()=>{},
            setTimeout: (fn, ms)=>{ timeouts.push({fn, ms}); return timeouts.length },
            clearTimeout: ()=>{},
        })

        let video
        YouTube(v=>{ video = v })
        video.src = 'https://youtube.com/watch?v=test'
        video.load()

        return {video, created, messages, timeouts, calls,
            bridgeId: created[0].src.match(/bridgeId=([^&]+)/)[1]}
    }

    it('shows the noplayed overlay and stops retrying when the bridge never becomes ready', ()=>{
        const s = setup()
        const onMessage = s.messages[0]

        // прожигаем весь бюджет ретраев (50мс-пере-вооружения), с защитой от бесконечности
        let waits = 0
        for(;;){
            const i = s.timeouts.findIndex(t => t.ms === 50)
            if(i < 0) break
            if(++waits > 400) throw new Error('waitFrame никогда не останавливается')
            s.timeouts.splice(i, 1)[0].fn()
        }

        // ~10 секунд ретраев по 50мс — и ни одним больше
        expect(waits).toBeLessThanOrEqual(200)
        expect(s.timeouts.filter(t => t.ms === 50)).toHaveLength(0)

        // тот же путь, что и у обработчика 'error': оверлей показан + плеер помечен ended
        expect(s.calls.find).toContain('.player-video__youtube-noplayed')
        expect(s.calls.removeClass).toContain('hide')
        expect(s.calls.text).toContain('player_youtube_no_support')
        expect(s.calls.addClass).toContain('ended')
    })

    it('posts init once on the existing timer when the bridge becomes ready before the cap', ()=>{
        const s = setup()
        const posts = []

        s.created[0].contentWindow = {postMessage: m=>posts.push(m)}
        s.created[0].onload()

        s.messages[0]({data: {bridgeId: s.bridgeId, type: 'bridgeReady'}})
        s.timeouts.splice(s.timeouts.findIndex(t => t.ms === 50), 1)[0].fn()

        expect(posts).toEqual([{bridgeId: s.bridgeId, type: 'init', data: {volume: 100}}])
        expect(s.calls.removeClass).not.toContain('hide')
    })

    // Внешнее ревью 2027-01: мост, дошедший уже после кап-оверлея, должен получать init с громкостью
    it('posts init when bridgeReady arrives after the wait cap expired', ()=>{
        const s = setup()

        // прожигаем весь бюджет — цикл уже сдался и таймеров 50мс не осталось
        let waits = 0
        for(;;){
            const i = s.timeouts.findIndex(t => t.ms === 50)
            if(i < 0) break
            if(++waits > 400) throw new Error('waitFrame никогда не останавливается')
            s.timeouts.splice(i, 1)[0].fn()
        }
        expect(s.timeouts.filter(t => t.ms === 50)).toHaveLength(0)

        const posts = []
        s.created[0].contentWindow = {postMessage: m=>posts.push(m)}
        s.created[0].onload()

        s.messages[0]({data: {bridgeId: s.bridgeId, type: 'bridgeReady'}})

        expect(posts).toEqual([{bridgeId: s.bridgeId, type: 'init', data: {volume: 100}}])
    })

    it('hides the wait-cap overlay when a late-but-successful statePlaying arrives', ()=>{
        const s = setup()

        // доводим до таймаута: оверлей показан (removeClass('hide')), плеер помечен 'ended'
        let waits = 0
        for(;;){
            const i = s.timeouts.findIndex(t => t.ms === 50)
            if(i < 0) break
            if(++waits > 400) throw new Error('waitFrame никогда не останавливается')
            s.timeouts.splice(i, 1)[0].fn()
        }
        expect(s.calls.removeClass).toContain('hide')

        // мост ожил поздно — playing приходит уже после таймаута
        const addedBefore = s.calls.addClass.length
        const removedBefore = s.calls.removeClass.length
        s.messages[0]({data: {bridgeId: s.bridgeId, type: 'stateChange', data: {state: 1}}})

        // оверлей снова скрыт, флаг 'ended' снят
        expect(s.calls.addClass.slice(addedBefore)).toContain('hide')
        expect(s.calls.removeClass.slice(removedBefore)).toContain('ended')
    })
})
