import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Subscribe from '../src/utils/subscribe'

// Аудит 2027-01 ч.2 №8 (план 2.4): при скрытой info-панели поллинг стата торрента
// должен реже ~30 с, при показе — возвращаться к шагу интервала (2 с).

function node(){
    const n = {value:'',classes:new Set(),children:[]}
    n.text = v=>v===undefined?n.value:(n.value=v,n)
    n.html = v=>{n.value=v;return n}
    n.find = ()=>node()
    n.prepend = ()=>n
    n.append = (...k)=>{n.children.push(...k);return n}
    n.empty = ()=>{n.children=[];return n}
    n.on = ()=>n
    n.addClass = c=>{n.classes.add(c);return n}
    n.removeClass = c=>{n.classes.delete(c);return n}
    n.toggleClass = (c,on)=>{on?n.classes.add(c):n.classes.delete(c);return n}
    n.hasClass = c=>n.classes.has(c)
    return n
}

function setup(){
    const requests = []
    function Reguest(){
        this.clear = vi.fn()
        this.timeout = vi.fn()
        this.silent = (url,success,fail)=>requests.push({url,success,fail})
    }
    const html = node()
    const Player = {listener:Subscribe(),playdata:()=>({iptv:false})}
    const Panel = {listener:Subscribe()}
    const Video = {listener:Subscribe(),video:()=>null,render:()=>node()}
    const Info = loadBrowserModule('src/interaction/player/info.js',{
        $:()=>node(), Template:{get:()=>html}, Subscribe:()=>({send:vi.fn(),follow:vi.fn()}),
        Reguest, Lang:{translate:k=>k}, Utils:{time:()=>{},bytesToSize:v=>String(v),parseTime:()=>({time:'00:00'})},
        Torserver:{ip:()=>'http://tor.invalid',url:()=>'http://tor.invalid',gstWork:()=>false,cache:vi.fn()},
        HeadBackward:()=>node(), Player, Panel, Video, Lampa:{Activity:{active:()=>({movie:{title:'Фильм'}})}},
        Date, Math, setTimeout, clearTimeout, setInterval, clearInterval
    })
    Info.init()
    return {requests,Player,Panel,html}
}

const play = {title:'Фильм',url:'http://tor.invalid/stream/file?index=0&play',torrent_hash:'h'}

beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(0)})
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers()})

describe('torrent stat polling (player/info.js)', ()=>{
    it('waits ~30s between polls while the panel is hidden', ()=>{
        const s = setup()
        s.Player.listener.send('start',play)
        vi.advanceTimersByTime(12000)
        expect(s.requests).toHaveLength(0)
        vi.advanceTimersByTime(16000) // t=28s — первый опрос
        expect(s.requests).toHaveLength(1)
        vi.advanceTimersByTime(28000) // t=56s — промежуток уже не меньше 30s
        expect(s.requests).toHaveLength(1)
        vi.advanceTimersByTime(4000)  // t=60s
        expect(s.requests).toHaveLength(2)
    })

    it('returns to the ~2s cadence on the next tick after the panel becomes visible', ()=>{
        const s = setup()
        s.Player.listener.send('start',play)
        s.Panel.listener.send('visible',{status:true})
        vi.advanceTimersByTime(4000)
        expect(s.requests).toHaveLength(2)
        vi.advanceTimersByTime(2000)
        expect(s.requests).toHaveLength(3)
        s.Panel.listener.send('visible',{status:false})
        vi.advanceTimersByTime(4000)
        expect(s.requests).toHaveLength(3)
    })

    it('stops the interval on player destroy', ()=>{
        const s = setup()
        s.Panel.listener.send('visible',{status:true})
        s.Player.listener.send('start',play)
        expect(s.requests).toHaveLength(1)
        s.Player.listener.send('destroy')
        vi.advanceTimersByTime(20000)
        expect(s.requests).toHaveLength(1)
    })
})
