import {describe, expect, it} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

const ASS = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1920',
    'PlayResY: 1080',
    '',
    '[V4+ Styles]',
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Effect",
    'Style: Default,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:05.00,0:00:15.00,Default,,0,0,0,,Hello world'
].join('\n')

function el(){
    return {
        style: {}, className: '', textContent: '', childNodes: [], parentNode: null,
        appendChild(c){ this.childNodes.push(c); c.parentNode = this },
        removeChild(c){
            let i = this.childNodes.indexOf(c)

            if(i >= 0) this.childNodes.splice(i, 1)

            c.parentNode = null
        }
    }
}

// Монтируем production-связку: index.show() -> хост с time() -> реальный SimpleAss, кадр через renderAt()
function mount(){
    let Parser = loadBrowserModule('src/interaction/player/subtitles/ass/parser.js', {})

    let SimpleAss = loadBrowserModule('src/interaction/player/subtitles/ass/simple.js', {
        Parser, console,
        document: {createElement: ()=> el()},
        requestAnimationFrame: ()=> 1, cancelAnimationFrame: ()=> {},
        performance: {now: ()=> 5000}
    })

    let shiftValue = '0'
    let clock = 1700000000000
    let shiftReads = 0
    let host = null
    let inst = null

    let Ass = loadBrowserModule('src/interaction/player/subtitles/ass/index.js', {
        console,
        Date: {now: ()=> clock},
        Storage: {
            get(name, def){
                if(name === 'player_subs_shift_time'){
                    shiftReads++

                    return shiftValue
                }

                return def === undefined ? '' : def
            },
            field: ()=> false
        },
        Reguest: function(){ this.timeout = ()=> {}; this.silent = (url, ok)=> ok(ASS) },
        SimpleAss: function(h){ host = h; inst = new SimpleAss(h); return inst },
        Jassub: {supported: ()=> false, create: ()=> ({})},
        Fonts: {}, Readable: {transform: t=> t}, TorFonts: {}
    })

    let video = {currentTime: 10, videoWidth: 1920, videoHeight: 1080, getBoundingClientRect: ()=> ({left: 0, top: 0, width: 1280, height: 720})}

    Ass.show('/subs.ass', video, el(), {})

    return {
        get reads(){ return shiftReads },
        get shift(){ return shiftValue },
        set shift(v){ shiftValue = v },
        advance: ms=>{ clock += ms },
        time: ()=> host.time(),
        frame: ()=> inst.renderAt()
    }
}

describe('ASS simple: кэш сдвига субтитров в host.time()', ()=>{
    it('не читает localStorage сдвига каждый кадр', ()=>{
        let m = mount()

        for(let i = 0; i < 30; i++) m.frame()

        expect(m.reads).toBeLessThanOrEqual(2)
    })

    it('подхватывает изменённый сдвиг только после окна обновления в 1 с', ()=>{
        let m = mount()

        expect(m.time()).toBeCloseTo(10, 6)

        m.shift = '2'

        // в пределах той же секунды — старый кэш
        expect(m.time()).toBeCloseTo(10, 6)

        m.advance(1001)

        expect(m.time()).toBeCloseTo(8, 6)
    })
})
