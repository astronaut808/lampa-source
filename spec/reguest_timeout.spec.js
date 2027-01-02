import {describe,expect,it} from 'vitest'
import {vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Subscribe from '../src/utils/subscribe'
import Arrays from '../src/utils/arrays'

// need.timeout живёт в экземпляре: конструктор 30000, timeout(x) ставит x навсегда этому экземпляру.
// Раньше каждый запрос сбрасывал его обратно в 30000 — короткий лимит действовал ровно один раз.
function harness(extra = {}){
    let timeouts = []
    let posts = []

    const Request = loadBrowserModule('src/utils/reguest.js', {
        Subscribe,
        Arrays,
        Storage: {field: ()=>''},
        Base64: {encode: ()=>''},
        Noty: {show: ()=>{}},
        Android: {httpReq: (params)=>timeouts.push(params.timeout)},
        Lang: {translate: (a)=>a},
        Platform: {is: ()=>false},
        Manifest: {cub_domain: 'cub', cub_mirrors: []},
        Mirrors: {connected: ()=>true},
        Hosts: {parse: ()=>null, pick: ()=>null, replace: (u)=>u, fail: ()=>{}, success: ()=>{}},
        Cache: {getData: ()=>Promise.resolve(null), rewriteData: ()=>Promise.resolve()},
        Utils: {protocol: ()=>'http://'},
        $: {ajax: (data)=>{ timeouts.push(data.timeout); posts.push(data.data) }},
        window: {location: {protocol: 'https:'}},
        Lampa: {Listener: {send: ()=>{}, follow: ()=>{}}},
        console: {log: vi.fn(), error: vi.fn()},
        Date,
        Promise,
        ...extra,
    })

    return {Request, timeouts, posts}
}

describe('reguest timeout', ()=>{
    it('timeout экземпляра сохраняется между запросами', ()=>{
        const {Request, timeouts} = harness()

        let net = new Request()

        net.timeout(2000)
        net.silent('http://a/1', ()=>{})
        net.silent('http://a/2', ()=>{})

        expect(timeouts).toEqual([2000, 2000])
    })

    it('новый экземпляр стартует с дефолтом 30000', ()=>{
        const {Request, timeouts} = harness()

        let a = new Request()
        let b = new Request()
        let c = new Request()

        a.silent('http://a/1', ()=>{})
        b.timeout(1000)
        b.silent('http://a/2', ()=>{})
        c.silent('http://a/3', ()=>{})

        expect(timeouts).toEqual([30000, 1000, 30000])
    })

    it('params.timeout перекрывает экземпляр и не запоминается', ()=>{
        const {Request, timeouts} = harness()

        let net = new Request()

        net.silent('http://a/1', ()=>{}, null, null, {timeout: 5000})
        net.silent('http://a/2', ()=>{})

        expect(timeouts).toEqual([5000, 30000])
    })

    it('нативный android-путь тоже держит timeout экземпляра', ()=>{
        const {Request, timeouts} = harness({Platform: {is: (name)=>name == 'android'}})

        let net = new Request()

        net.timeout(2000)
        net.native('http://a/1', ()=>{})
        net.native('http://a/2', ()=>{})

        expect(timeouts).toEqual([2000, 2000])
    })

    // репрезентативный вид конвертированного call-site (torserver.js /viewed, 4117a2f2):
    // одного достаточно — все конверсии (app + plugins) читают одну строку reguest
    // `params.timeout || need.timeout`; плагины юнит-харнеса не имеют вовсе.
    it('конвертированный site: timeout и тело доезжают до ajax, голый запрос после — на дефолте', ()=>{
        const {Request, timeouts, posts} = harness()

        let net = new Request()

        net.silent('http://t/viewed', ()=>{}, ()=>{}, {action: 'get'}, {timeout: 5000})
        net.silent('http://t/torrents', ()=>{}, ()=>{})

        expect(timeouts).toEqual([5000, 30000])
        expect(posts[0]).toEqual({action: 'get'})
        expect(posts[1]).toBe(undefined)
    })
})
