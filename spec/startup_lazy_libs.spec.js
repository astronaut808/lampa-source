import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

// Старт без мусора: dash/qrcode грузятся только по первому требованию (неудача — cooldown 5 минут),
// удалённые плагины-сервисы CUB — только при явном LAMPA_SERVICES_PLUGINS_ENABLED,
// локальные ./plugins_black_list.json и ./plugins/modification.js не запрашиваются.
describe('lazy service libs (startup junk removal)', ()=>{
    function loadLibs(runtime, lampa_settings = {services: true, iptv: false}){
        const include = vi.fn()
        const CustomConfig = loadBrowserModule('src/custom/config.js', {window: {LampaRuntimeConfig: runtime}})
        const Libs = loadBrowserModule('src/services/libs.js', {
            CustomConfig, Manifest: {cub_domain: 'cub.example'},
            window: {location: {hostname: 'lampa.astro.home', protocol: 'http:', href: 'http://lampa.astro.home'}, lampa_settings},
            Utils: {protocol: ()=> 'http://', putScriptAsync: include, vendorUrl: lib=> './vender/' + lib}
        })
        Libs.init()
        return include.mock.calls[0][0]
    }

    it('keeps only hls in the include list and excludes dash/qrcode by default', ()=>{
        expect(loadLibs(undefined)).toEqual(['./vender/hls/hls.js'])
    })

    it('loads cub service plugins only when the flag opts in', ()=>{
        expect(loadLibs({servicesPluginsEnabled: true})).toEqual([
            './vender/hls/hls.js', 'http://cub.example/plugin/sport', 'http://cub.example/plugin/tsarea'
        ])
    })

    it('still skips cub service plugins with the flag on but iptv mode', ()=>{
        expect(loadLibs({servicesPluginsEnabled: true}, {services: true, iptv: true})).toEqual(['./vender/hls/hls.js'])
    })

    it('still skips cub service plugins with the flag on but services disabled', ()=>{
        expect(loadLibs({servicesPluginsEnabled: true}, {services: false, iptv: false})).toEqual(['./vender/hls/hls.js'])
    })
})

describe('Utils.qrcode / ensureLib lazy loader', ()=>{
    function setup(location = {protocol: 'http:', href: 'http://lampa.test/'}){
        const window = {location}
        const scripts = []
        const clock = {now: 1000000}

        const Utils = loadBrowserModule('src/utils/utils.js', {
            window,
            Date: {now: ()=>clock.now},
            document: {
                createElement: ()=>({setAttribute(name, value){ this[name] = value }}),
                body: {appendChild(s){ scripts.push(s) }}
            },
            Manifest: {github_lampa: 'https://yumata.github.io/lampa/', cub_domain: 'cub.example'},
            Lampa: {Manifest: {cub_domain: 'cub.example'}},
            jQuery: class {},
            console: {log: vi.fn(), warn: vi.fn(), error: vi.fn()},
            setTimeout: ()=>0, clearTimeout: ()=>{},
        })

        function installLib(){
            window.qrcode = ()=>({
                addData(){}, make(){}, createSvgTag: ()=>'<svg>qr</svg>'
            })
        }

        return {Utils, window, scripts, clock, installLib}
    }

    it('injects the vendor script once and paints after it loads', ()=>{
        const {Utils, scripts, installLib} = setup()
        const el = {innerHTML: ''}

        Utils.qrcode('https://cub.example', el, null)
        expect(scripts.map(s=>s.src)).toEqual(['./vender/qrcode/qrcode.js'])

        installLib()
        scripts[0].onload()
        expect(el.innerHTML).toBe('<svg>qr</svg>')

        // повторно скрипт не инжектится — библиотека уже загружена
        const el2 = {innerHTML: ''}
        Utils.qrcode('again', el2, null)
        expect(scripts).toHaveLength(1)
        expect(el2.innerHTML).toBe('<svg>qr</svg>')
    })

    it('renders all concurrent requests from a single injection', ()=>{
        const {Utils, scripts, installLib} = setup()
        const a = {innerHTML: ''}, b = {innerHTML: ''}

        Utils.qrcode('one', a, null)
        Utils.qrcode('two', b, null)
        expect(scripts).toHaveLength(1)

        installLib()
        scripts[0].onload()
        expect(a.innerHTML).toBe('<svg>qr</svg>')
        expect(b.innerHTML).toBe('<svg>qr</svg>')
    })

    it('keeps the error callback and throttles retries with a 5-minute cooldown', ()=>{
        const {Utils, scripts, clock, installLib} = setup()
        const el = {innerHTML: ''}
        const error = vi.fn()

        Utils.qrcode('x', el, error)
        scripts[0].onerror()
        expect(error).toHaveBeenCalledTimes(1)

        // внутри cooldown: без повторных инжектов и без зависших колбэков
        clock.now += 60000
        Utils.qrcode('x', el, error)
        expect(scripts).toHaveLength(1)
        expect(error).toHaveBeenCalledTimes(2)

        // cooldown истек — попытка снова (преходящий сбой восстанавливается)
        clock.now += 5 * 60000
        Utils.qrcode('x', el, error)
        expect(scripts).toHaveLength(2)

        // успех снимает метку неудачи
        installLib()
        scripts[1].onload()
        expect(el.innerHTML).toBe('<svg>qr</svg>')
        Utils.qrcode('x', el, error)
        expect(scripts).toHaveLength(2)
        expect(error).toHaveBeenCalledTimes(2)
    })

    it('paints immediately when window.qrcode is already present', ()=>{
        const {Utils, window, scripts} = setup()
        window.qrcode = ()=>({addData(){}, make(){}, createSvgTag: ()=>'<svg>qr</svg>'})

        const el = {innerHTML: ''}
        Utils.qrcode('x', el, null)
        expect(scripts).toHaveLength(0)
        expect(el.innerHTML).toBe('<svg>qr</svg>')
    })

    it('uses the github base for vendor files on file: origins', ()=>{
        const {Utils, scripts} = setup({protocol: 'file:', href: 'file:///opt/lampa/index.html'})

        Utils.qrcode('x', {innerHTML: ''}, null)
        expect(scripts[0].src).toBe('https://yumata.github.io/lampa/vender/qrcode/qrcode.js')
    })
})

describe('plugins bootstrap without missing local files', ()=>{
    // cub-ответ: либо fail (ошибка сети), либо список url-ов
    function loadPlugins(cub_result){
        const silent = []
        const Status = loadBrowserModule('src/utils/status.js', {})
        const storage = {plugins_blacklist: []}
        const Storage = {get: (k, f)=>k == 'plugins' ? [] : storage[k] ?? f, set: vi.fn(), field: ()=>''}
        const Plugins = loadBrowserModule('src/core/plugins.js', {
            Request: class {
                silent(url, success, fail){
                    silent.push(url)
                    cub_result ? success(cub_result) : fail()
                }
            },
            Status, Storage,
            Utils: {protocol: ()=> 'https://', addUrlComponent: u=>u, rewriteIfHTTPS: u=>u},
            Manifest: {cub_domain: 'cub.example'},
            Account: {Api: {plugins: cb=>cb([])}, Permit: {access: false}},
            window: {lampa_settings: {plugins_use: true, disable_features: {}}},
            console: {log: vi.fn(), warn: vi.fn(), error: vi.fn()},
        })
        return {Plugins, silent, Storage, done: vi.fn()}
    }

    it('never fetches ./plugins_black_list.json and completes the Status contract', ()=>{
        const {Plugins, silent, done} = loadPlugins(null)

        Plugins.task(done)

        expect(silent).toEqual(['https://cub.example/api/plugins/blacklist'])
        expect(done).toHaveBeenCalledTimes(1)
    })

    it('merges the cub blacklist with an empty custom list on the success path', ()=>{
        const {Plugins, silent, Storage, done} = loadPlugins([{url: 'https://blocked.example/x.js'}])

        Plugins.task(done)

        expect(Storage.set).toHaveBeenCalledWith('plugins_blacklist', ['https://blocked.example/x.js'])
        expect(done).toHaveBeenCalledTimes(1)
        expect(Plugins.awaits()).toEqual([])
    })

    it('drops ./plugins/modification.js from the include list', ()=>{
        const {Plugins, silent, done} = loadPlugins(null)

        Plugins.task(done)

        expect(Plugins.awaits()).toEqual([])
        expect(Plugins.awaits().concat(silent).join()).not.toContain('modification.js')
    })

    // загрузка реального Utils с мокнутыми браузерными границами (as в блоке ensureLib)
    function loadRealUtils(){
        return loadBrowserModule('src/utils/utils.js', {
            window: {location: {protocol: 'http:', href: 'http://lampa.test/'}},
            document: {
                createElement: ()=>({setAttribute(name, value){ this[name] = value }}),
                body: {appendChild(){}}
            },
            Manifest: {github_lampa: 'https://yumata.github.io/lampa/', cub_domain: 'cub.example'},
            Lampa: {Manifest: {cub_domain: 'cub.example'}},
            jQuery: class {},
            console: {log: vi.fn(), warn: vi.fn(), error: vi.fn()},
            setTimeout: ()=>0, clearTimeout: ()=>{},
        })
    }

    it('putScriptAsync on an empty list calls complete once (no error/success)', ()=>{
        const Utils = loadRealUtils()
        const complete = vi.fn(), error = vi.fn(), success = vi.fn()

        Utils.putScriptAsync([], complete, error, success)

        expect(complete).toHaveBeenCalledTimes(1)
        expect(error).not.toHaveBeenCalled()
        expect(success).not.toHaveBeenCalled()
    })

    it('Plugins.load without awaits fires the callback without waiting for the 5s fallback timer', ()=>{
        const Utils = loadRealUtils()
        const Status = loadBrowserModule('src/utils/status.js', {})
        const Storage = {get: (k, f)=>k == 'plugins' ? [] : f, set: vi.fn(), field: ()=>''}
        const Plugins = loadBrowserModule('src/core/plugins.js', {
            Request: class { silent(url, success, fail){ fail() } },
            Status, Storage,
            Utils: {
                protocol: ()=> 'https://',
                addUrlComponent: u=>u,
                rewriteIfHTTPS: u=>u,
                putScriptAsync: Utils.putScriptAsync
            },
            Manifest: {cub_domain: 'cub.example'},
            Account: {Api: {plugins: cb=>cb([])}, Permit: {access: false}},
            window: {lampa_settings: {plugins_use: true, disable_features: {}}},
            console: {log: vi.fn(), warn: vi.fn(), error: vi.fn()},
        })
        const loaded = vi.fn()

        expect(Plugins.awaits()).toEqual([])

        Plugins.load(loaded)

        expect(loaded).toHaveBeenCalledTimes(1)
    })
})
