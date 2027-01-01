import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Subscribe from '../src/utils/subscribe'

// Аудит 2027-01 №1: пустой сохранённый terminal_access не должен совпадать с пустым входящим кодом,
// иначе terminal_activate/terminal_eval открывают eval произвольного JS поверх LAN-сокета.
function setup(storedCode){
    const sockets = []
    const probe = []

    class FakeSocket{
        constructor(url){ this.url = url; this.readyState = 1; this.events = {}; this.sent = []; sockets.push(this) }
        addEventListener(name, fn){ this.events[name] = fn }
        send(data){ this.sent.push(JSON.parse(data)) }
        close(){}
        message(obj){ this.events.message({data: JSON.stringify(obj)}) }
        results(){ return this.sent.filter(m=>m.method === 'terminal_result') }
    }

    const values = {terminal_access: storedCode}

    const Socket = loadBrowserModule('src/core/socket.js', {
        window: {lampa_settings: {socket_use: true, socket_methods: true}},
        WebSocket: FakeSocket,
        navigator: {userAgent: 'vitest'},
        console: {log: vi.fn(), error: vi.fn(), warn: vi.fn()},
        setTimeout: ()=>0, clearTimeout: ()=>{}, setInterval: ()=>0, clearInterval: ()=>{},
        probe,
        Utils: {uid: ()=>'test-uid', capitalizeFirstLetter: s=>s},
        Subscribe,
        Storage: {get: (key, fallback)=>values[key] ?? fallback, field: ()=>'Test'},
        Platform: {is: ()=>false, get: ()=>'android'},
        Manifest: {soc_mirrors: ['socket.example']},
        Markers: {live: vi.fn(), error: vi.fn(), pass: vi.fn(), bad: vi.fn()},
        Timer: {add: vi.fn()},
        Account: {hasPremium: ()=>false, Permit: {}},
        Arrays: {isObject: v=>v && typeof v === 'object', isArray: Array.isArray},
        CustomConfig: {cubPresenceEnabled: false},
    })

    Socket.init()

    return {Socket, socket: sockets[0], probe}
}

describe('socket terminal code guard', ()=>{
    it('rejects activate with an empty incoming code when no code is stored', ()=>{
        const s = setup('')

        s.socket.message({method: 'terminal_activate', data: {code: ''}})

        expect(s.socket.results()).toHaveLength(0)
        expect(s.Socket.terminalAccess()).toBe(false)
    })

    it('rejects eval with an empty incoming code when no code is stored (no eval executed)', ()=>{
        const s = setup('')

        s.socket.message({method: 'terminal_eval', data: {code: '', eval: 'probe.push(1)'}})

        expect(s.probe).toHaveLength(0)
        expect(s.socket.results()).toHaveLength(0)
    })

    it('activates and evaluates when stored and incoming codes are non-empty and equal', ()=>{
        const s = setup('secret')

        s.socket.message({method: 'terminal_activate', data: {code: 'secret'}})

        expect(s.Socket.terminalAccess()).toBe(true)
        expect(s.socket.results()).toEqual([
            expect.objectContaining({method: 'terminal_result', result: 'Terminal access activated'})
        ])

        s.socket.message({method: 'terminal_eval', data: {code: 'secret', eval: '2 + 2'}})

        expect(s.socket.results()).toHaveLength(2)
        expect(s.socket.results()[1]).toMatchObject({method: 'terminal_result', result: 4})
    })

    it('rejects eval with a wrong non-empty code', ()=>{
        const s = setup('secret')

        s.socket.message({method: 'terminal_eval', data: {code: 'wrong', eval: 'probe.push(1)'}})

        expect(s.probe).toHaveLength(0)
        expect(s.socket.results()).toHaveLength(0)
    })
})
