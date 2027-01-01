import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

// Аудит 2027-01 №3: setTracks([]) не должен показывать кнопку дорожек —
// иначе остаётся мёртвый элемент, на который садится фокус панели.
function setup(){
    class Box{
        constructor(){ this.classes = new Set(); this.text_value = '' }
        on(){ return this }
        text(v){ if(typeof v === 'undefined') return this.text_value; this.text_value = v; return this }
        toggleClass(name, value){ value ? this.classes.add(name) : this.classes.delete(name); return this }
    }
    const elems = {}
    const Option = loadBrowserModule('src/interaction/player/panel/option.js', {
        Html: {elem: name=>elems[name] ||= new Box()},
        Controller: {enabled: ()=>({name: 'player_panel'}), toggle: vi.fn()},
        Select: {show: vi.fn()},
        listener: {send: vi.fn()},
        Arrays: {isArray: Array.isArray, insert: (a, i, v)=>a.splice(i, 0, v)},
        Lang: {translate: x=>x},
        Utils: {qualityToText: x=>String(x || '')},
    })
    Option.init()
    return {Option, elems}
}

describe('player panel tracks button visibility', ()=>{
    it('hides the tracks button for an empty array, like subtitles', ()=>{
        const s = setup()
        s.Option.setTracks([])
        expect(s.elems.tracks.classes.has('hide')).toBe(true)
    })

    it('shows the tracks button for a non-empty array and re-hides it when tracks disappear', ()=>{
        const s = setup()
        s.Option.setTracks([{id: 0}])
        expect(s.elems.tracks.classes.has('hide')).toBe(false)
        s.Option.setTracks([])
        expect(s.elems.tracks.classes.has('hide')).toBe(true)
    })

    it('ignores a missing argument without touching the button', ()=>{
        const s = setup()
        s.Option.setTracks([{id: 0}])
        s.Option.setTracks(null)
        expect(s.elems.tracks.classes.has('hide')).toBe(false)
    })
})

// Аудит 2027-01 ревью F4: LEVEL_SWITCHED шлёт setLevels повторно — метка не должна замирать,
// а список из playdata (setQualities) — затищаться распарсенными HLS-уровнями.
describe('player panel quality label', ()=>{
    it('refreshes the label on every HLS level callback', ()=>{
        const s = setup()
        const levels = [{title:'720p'},{title:'1080p'}]
        s.Option.setLevels(levels, '720p')
        expect(s.elems.quality.text()).toBe('720p')
        s.Option.setLevels(levels, '1080p')
        expect(s.elems.quality.text()).toBe('1080p')
    })

    it('never lets parsed HLS levels clobber playdata qualities', ()=>{
        const s = setup()
        const play = {'1080p':'a.m3u8','720p':'b.m3u8'}
        s.Option.setQualities(play, 'a.m3u8')
        expect(s.elems.quality.text()).toBe('1080p')
        s.Option.setLevels([{title:'480p'}], '480p')
        expect(s.elems.quality.text()).toBe('1080p')
        expect(s.Option.hasQuality()).toBe(play)
    })
})
