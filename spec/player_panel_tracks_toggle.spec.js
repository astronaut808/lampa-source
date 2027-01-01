import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

// Аудит 2027-01 №3: setTracks([]) не должен показывать кнопку дорожек —
// иначе остаётся мёртвый элемент, на который садится фокус панели.
function setup(){
    class Box{
        constructor(){ this.classes = new Set() }
        on(){ return this } text(){ return this }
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
        Utils: {},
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
