import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

// LAMPA_REGION — детерминированный код страны: без гео-запроса, без Storage-кэша,
// response_code/window.vpn_region/TMDBProxy как в успешном сетевом пути.
function setup(region, lampa_settings = {geo: true, disable_features: {}}){
    const ajax = vi.fn()
    const init = vi.fn()
    const Storage = {get: vi.fn(() => '{}'), set: vi.fn(), field: () => ''}
    const window = {lampa_settings, vpn_region: null}

    const VPN = loadBrowserModule('src/core/vpn.js', {
        window,
        $: {ajax},
        CustomConfig: {region},
        Manifest: {cub_domain: 'cub.example'},
        Request: class {errorDecode(){ return 'decoded' }},
        Storage,
        Arrays: {extend: ()=>{}},
        Utils: {protocol: ()=> 'https://'},
        TMDBProxy: {init},
        console: {log: vi.fn(), warn: vi.fn(), error: vi.fn()},
        Date,
    })

    return {VPN, ajax, init, Storage, window}
}

describe('LAMPA_REGION fixed region', ()=>{
    it('task() fires immediately with zero geo requests for a foreign code', ()=>{
        const {VPN, ajax, init, window} = setup('fi')
        const done = vi.fn()

        VPN.task(done)

        expect(done).toHaveBeenCalledTimes(1)
        expect(ajax).not.toHaveBeenCalled()
        expect(window.vpn_region).toBe('fi')
        expect(VPN.is(['ru', 'by'])).toBe(false)
        expect(init).not.toHaveBeenCalled()
    })

    it('normalizes the code and keeps the ru/by TMDB Proxy rule', ()=>{
        const {VPN, ajax, init, window} = setup('RU ')
        const done = vi.fn()

        VPN.task(done)

        expect(ajax).not.toHaveBeenCalled()
        expect(window.vpn_region).toBe('ru')
        expect(VPN.is(['ru', 'by'])).toBe(true)
        expect(init).toHaveBeenCalledTimes(1)
    })

    it('region() returns the fixed code without touching Storage or network', ()=>{
        const {VPN, ajax, Storage, window} = setup('de')
        const cb = vi.fn()

        VPN.region(cb)

        expect(cb).toHaveBeenCalledWith('de')
        expect(Storage.get).not.toHaveBeenCalled()
        expect(Storage.set).not.toHaveBeenCalled()
        expect(ajax).not.toHaveBeenCalled()
        expect(window.vpn_region).toBe('de')
    })

    it('launches TMDB Proxy once across task() and region()', ()=>{
        const {VPN, init} = setup('by')

        VPN.task(vi.fn())
        VPN.region(vi.fn())

        expect(init).toHaveBeenCalledTimes(1)
    })

    it('fixed region wins over lampa_settings.geo=false', ()=>{
        const {VPN, ajax, window} = setup('de', {geo: false, disable_features: {}})
        const done = vi.fn()

        VPN.task(done)

        expect(done).toHaveBeenCalledTimes(1)
        expect(ajax).not.toHaveBeenCalled()
        expect(window.vpn_region).toBe('de')
        expect(VPN.is(['ru', 'by'])).toBe(false)
    })

    it('guards the callback like the rest of the module', ()=>{
        const {VPN, ajax} = setup('de')

        expect(()=>{
            VPN.task()
            VPN.region()
        }).not.toThrow()
        expect(ajax).not.toHaveBeenCalled()
    })

    it('whitespace-only value falls back to the network path (fixed_code is falsy)', ()=>{
        const {VPN, ajax} = setup('   ')

        VPN.task(vi.fn())

        expect(ajax).toHaveBeenCalledTimes(1)
    })

    it('auto keeps the original network path', ()=>{
        const {VPN, ajax, window} = setup('auto')
        const done = vi.fn()

        VPN.task(done)

        expect(done).not.toHaveBeenCalled()
        expect(ajax).toHaveBeenCalledTimes(1)
        expect(ajax.mock.calls[0][0].url).toBe('https://geo.cub.example')

        // ответ сети отрабатывает как раньше
        ajax.mock.calls[0][0].success('fi')
        expect(done).toHaveBeenCalledTimes(1)
        expect(window.vpn_region).toBe('fi')
        expect(VPN.is(['ru', 'by'])).toBe(false)
    })

    it('region() auto still consults the Storage cache', ()=>{
        const {VPN, ajax, Storage} = setup('auto')

        Storage.get.mockReturnValue({code: 'nl', time: Date.now()})

        const cb = vi.fn()
        VPN.region(cb)

        expect(cb).toHaveBeenCalledWith('nl')
        expect(ajax).not.toHaveBeenCalled()
    })
})
