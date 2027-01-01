// Astronaut custom tests: the fork's strict domain-reset logic in Mirrors.task() (kept through the 3.5.8 merge).
// Ported from the pre-merge spec/mirrors.spec.js and rebased onto the 3.5.8 mirror architecture (Hosts/scoring).
// The full mirror-scoring/redirect behavior of the new architecture is covered by upstream spec/mirrors.spec.js;
// the old "parallel 1+count*2 protocol checks" assertions tested the pre-3.5.4 implementation and are not portable.
import {describe, expect, it, vi} from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

// Execute the complete production module; only browser I/O is replaced.
function loadModule(path, globals){
    const source = fs.readFileSync(new URL(path, import.meta.url), 'utf8')
        .replace(/^import .* from .*$/gm, '')
        .replace('export default', 'globalThis.result =')
    const context = {...globals}
    vm.runInNewContext(source, context, {filename: path})
    return context.result
}

function setup({domain = 'cub.black', alive = 'https://cub.best', enabled = true, persist = true} = {}){
    const values = {cub_domain: domain, cub_alive: alive, cub_mirrors: [domain], cub_mirror_fixed: false}
    Object.defineProperty(values, 'cub_mirrors_allowed', {get: ()=> values.cub_mirror_fixed ? [values.cub_domain] : values.cub_mirrors})
    const window = {lampa_settings: {mirrors: enabled}, location: {protocol: 'https:'}, addEventListener: vi.fn()}
    const Manifest = values
    const Storage = {set: vi.fn((key, value)=>{if(persist) values[key] = value}), get: (_, d)=>d}
    const requests = [], callbacks = vi.fn()
    const Timer = {add: vi.fn()}
    const Markers = {normal: vi.fn(), error: vi.fn()}
    const Hosts = {onBlock: vi.fn(), reset: vi.fn(), checked: vi.fn()}
    const Mirrors = loadModule('../src/core/mirrors.js', {
        Manifest, Storage, Timer, Markers, Hosts, window,
        setTimeout: vi.fn(()=>1), clearTimeout: vi.fn(),
        $: {ajax: options=>requests.push(options)},
        console: {log: vi.fn(), warn: vi.fn(), error: vi.fn()}
    })
    return {
        values, Manifest, Storage, requests, callbacks, Timer, Markers, Hosts, Mirrors,
        start(){Mirrors.task(callbacks)},
        reply(index, success){
            const request = requests[index]
            if(success) request.success(request.data && request.data.data ? request.data.data : '')
            else request.error()
        }
    }
}

describe('CUB mirror selection (Astronaut reset contract)', ()=>{
    it('checks the selected domain instead of a stale cached mirror', ()=>{
        const s = setup()
        s.start()
        expect(s.requests[0].url).toBe('https://cub.black/api/checker')
        expect(s.Storage.set.mock.calls).toEqual([['cub_alive', 'https://cub.black', true]])
        s.reply(0, true)
        expect(s.callbacks).toHaveBeenCalledTimes(1)
    })

    it.each(['https://notcub.black', 'https://sub.cub.black', 'https://example.invalid/cub.black', 'https://cub.black.mirror.invalid'])('rejects substring-only matches: %s', alive=>{
        const s = setup({alive})
        s.start()
        expect(s.requests[0].url).toBe('https://cub.black/api/checker')
        expect(s.Storage.set).toHaveBeenCalledWith('cub_alive', 'https://cub.black', true)
    })

    it.each(['http://', 'https://'])('preserves a matching %s mirror without rewriting it', protocol=>{
        const s = setup({alive: protocol + 'cub.black'})
        s.start(); s.reply(0, true)
        expect(s.requests[0].url).toBe(protocol + 'cub.black/api/checker')
        expect(s.Storage.set).not.toHaveBeenCalled()
        expect(s.callbacks).toHaveBeenCalledTimes(1)
    })

    it.each(['http://', 'https://'])('preserves custom hosts and ports with %s', protocol=>{
        const domain = 'home.example:8443'
        const s = setup({domain, alive: protocol + domain})
        s.start()
        expect(s.requests[0].url).toBe(protocol + domain + '/api/checker')
        expect(s.Storage.set).not.toHaveBeenCalled()
    })

    it('uses the default HTTPS address when no cached address exists', ()=>{
        const s = setup({alive: ''})
        s.start()
        expect(s.requests[0].url).toBe('https://cub.black/api/checker')
        expect(s.Storage.set).toHaveBeenCalledWith('cub_alive', 'https://cub.black', true)
    })

    it('does not depend on a successful persistent storage write', ()=>{
        const s = setup({persist: false})
        s.start()
        expect(s.values.cub_alive).toBe('https://cub.best')
        expect(s.requests[0].url).toBe('https://cub.black/api/checker')
        s.reply(0, true)
        expect(s.callbacks).toHaveBeenCalledTimes(1)
    })

    it('does not rewrite the mirror again on a subsequent successful check', ()=>{
        const s = setup()
        s.start(); s.reply(0, true)
        // index 1 belongs to the background search() rate-check started by the answered task
        s.start(); s.reply(2, true)
        expect(s.Storage.set.mock.calls.filter(call=>call[0] === 'cub_alive')).toHaveLength(1)
        expect(s.callbacks).toHaveBeenCalledTimes(2)
    })

    it('skips requests and storage writes when mirror checking is disabled', ()=>{
        const s = setup({enabled: false})
        s.start()
        expect(s.requests).toHaveLength(0)
        expect(s.Storage.set).not.toHaveBeenCalled()
        expect(s.callbacks).toHaveBeenCalledTimes(1)
        expect(()=>s.Mirrors.task()).not.toThrow()
    })

    it('retains periodic checks every fifteen minutes without requiring a callback', ()=>{
        const s = setup({alive: 'https://cub.black'})
        s.Mirrors.init()
        expect(s.Timer.add).toHaveBeenCalledTimes(1)
        expect(s.Timer.add.mock.calls[0][0]).toBe(900000)
        s.Timer.add.mock.calls[0][1]()
        expect(s.requests[0].url).toBe('https://cub.black/api/checker')
        expect(()=>s.reply(0, true)).not.toThrow()
    })
})
