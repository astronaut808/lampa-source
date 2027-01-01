import {describe, expect, it} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

// Голден снят с текущей реализации dialogueStyles (до замены getModel на дешёвые проверки) —
// любой сдвиг классификации стилей в рефакторинге сломает этот спек (аудит 2027-01 ч.3 №9).

const LINES = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 1920',
    'PlayResY: 1080',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Effect',
    'Style: Bottom,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,',
    'Style: Top,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,8,10,10,10,',
    'Style: Center,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,5,10,10,10,',
    'Style: Kara,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,',
    'Style: Sign,Arial,40,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,5,10,10,10,',
    'Style: MidOver,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,',
    'Style: Mostly,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,',
    'Style: Unused,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,2,10,10,10,',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Bottom,,0,0,0,,First line',
    'Dialogue: 0,0:00:03.00,0:00:04.00,Bottom,,0,0,0,,Second line',
    'Dialogue: 0,0:00:05.00,0:00:06.00,Bottom,,0,0,0,,{\\a6}legacy align maps to top',
    'Dialogue: 0,0:00:07.00,0:00:08.00,Bottom,,0,0,0,,',
    'Dialogue: 0,0:00:02.00,0:00:03.00,Top,,0,0,0,,Top line',
    'Dialogue: 0,0:00:04.00,0:00:05.00,Top,,0,0,0,,{\\an1}bottom-left still band',
    'Dialogue: 0,0:00:06.00,0:00:07.00,Center,,0,0,0,,Center caption',
    'Dialogue: 0,0:00:08.00,0:00:09.00,Center,,0,0,0,,Another caption',
    'Dialogue: 0,0:00:02.50,0:00:03.50,Kara,,0,0,0,,{\\k100}la{\\k200}la',
    'Dialogue: 0,0:00:06.50,0:00:07.50,Kara,,0,0,0,,{\\kf50\\ko50}song',
    'Dialogue: 0,0:00:09.00,0:00:10.00,Sign,,0,0,0,,{\\pos(960,300)}Title sign',
    'Dialogue: 0,0:00:11.00,0:00:16.00,Sign,,0,0,0,,{\\move(10,10,100,100)(0,5000)}Scrolling sign',
    'Dialogue: 0,0:00:03.00,0:00:04.00,MidOver,,0,0,0,,{\\an5}forced center one',
    'Dialogue: 0,0:00:05.00,0:00:06.00,MidOver,,0,0,0,,{\\an5}forced center two',
    'Dialogue: 0,0:00:01.50,0:00:02.50,Mostly,,0,0,0,,Plain one',
    'Dialogue: 0,0:00:02.50,0:00:03.50,Mostly,,0,0,0,,Plain two',
    'Dialogue: 0,0:00:03.50,0:00:04.50,Mostly,,0,0,0,,Plain three',
    'Dialogue: 0,0:00:04.50,0:00:05.50,Mostly,,0,0,0,,Plain four',
    'Dialogue: 0,0:00:05.50,0:00:06.50,Mostly,,0,0,0,,{\\pos(5,5)}positioned one'
]

const FIXTURE = LINES.join('\n')

// стили основных реплик по версии текущего getModel: Bottom (100% plain, есть \\a6), Mostly (ровно 80%: 4/5),
// Top (2/2, есть \\an1 в полосе). Не входят: Center (an5), Kara (karaoke), Sign (\\pos/\\move),
// MidOver (все события \\an5), Unused (нет событий)
const GOLDEN = {
    stroke: [
        'Style: Bottom,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3.78,0,2,10,10,10,',
        'Style: Top,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3.78,0,8,10,10,10,',
        'Style: Mostly,Arial,60,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3.78,0,2,10,10,10,'
    ],
    backdrop: [
        'Style: Bottom,Arial,60,&H00FFFFFF,&H000000FF,&H73000000,&H00000000,0,0,0,0,100,100,0,0,3,12,0,2,10,10,10,',
        'Style: Top,Arial,60,&H00FFFFFF,&H000000FF,&H73000000,&H00000000,0,0,0,0,100,100,0,0,3,12,0,8,10,10,10,',
        'Style: Mostly,Arial,60,&H00FFFFFF,&H000000FF,&H73000000,&H00000000,0,0,0,0,100,100,0,0,3,12,0,2,10,10,10,'
    ],
    large: [
        'Style: Bottom,Arial,72,&H00FFFFFF,&H000000FF,&H73000000,&H00000000,0,0,0,0,100,100,0,0,3,14.4,0,2,10,10,10,',
        'Style: Top,Arial,72,&H00FFFFFF,&H000000FF,&H73000000,&H00000000,0,0,0,0,100,100,0,0,3,14.4,0,8,10,10,10,',
        'Style: Mostly,Arial,72,&H00FFFFFF,&H000000FF,&H73000000,&H00000000,0,0,0,0,100,100,0,0,3,14.4,0,2,10,10,10,'
    ]
}

function expected(golden){
    const byName = {}

    LINES.forEach((l, i)=>{
        if(/^style:/i.test(l)) byName[l.slice(7, l.indexOf(',', 7))] = i
    })

    const out = LINES.slice()

    golden.forEach(g=>{ out[byName[g.slice(7, g.indexOf(',', 7))]] = g })

    return out.join('\n')
}

function readable(){
    const Parser = loadBrowserModule('src/interaction/player/subtitles/ass/parser.js', {})

    return loadBrowserModule('src/interaction/player/subtitles/ass/readable.js', {Parser})
}

describe('ASS readable: голден трансформации (без регрессий при замене getModel)', ()=>{
    it('только контур', ()=>{
        expect(readable().transform(FIXTURE, {stroke: true, backdrop: false, size: 'normal'})).toBe(expected(GOLDEN.stroke))
    })

    it('только подложка', ()=>{
        expect(readable().transform(FIXTURE, {stroke: false, backdrop: true, size: 'normal'})).toBe(expected(GOLDEN.backdrop))
    })

    it('подложка + контур + крупный размер', ()=>{
        expect(readable().transform(FIXTURE, {stroke: true, backdrop: true, size: 'large'})).toBe(expected(GOLDEN.large))
    })

    it('без настроек — текст не меняется', ()=>{
        expect(readable().transform(FIXTURE, {stroke: false, backdrop: false, size: 'normal'})).toBe(FIXTURE)
    })

    it('список стилей основных реплик', ()=>{
        const Parser = loadBrowserModule('src/interaction/player/subtitles/ass/parser.js', {})

        expect(readable().dialogueStyles(Parser.parse(FIXTURE))).toEqual(['Bottom', 'Mostly', 'Top'])
    })

    it('несуществующий стиль события без Default — фолбэк как у parser, не падение', ()=>{
        const broken = [
            '[Script Info]',
            'ScriptType: v4.00+',
            'PlayResY: 1080',
            '',
            '[V4+ Styles]',
            'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Effect',
            'Style: Special,Arial,40,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,0,5,10,10,10,',
            '',
            '[Events]',
            'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
            'Dialogue: 0,0:00:01.00,0:00:02.00,Missing,,0,0,0,,Plain text with no style defined'
        ].join('\n')

        const doc = loadBrowserModule('src/interaction/player/subtitles/ass/parser.js', {}).parse(broken)

        expect(()=>readable().dialogueStyles(doc)).not.toThrow()
        expect(readable().dialogueStyles(doc)).toEqual([])
        expect(readable().transform(broken, {stroke: true, backdrop: true, size: 'large'})).toBe(broken)
    })
})
