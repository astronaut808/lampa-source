import {describe, expect, it} from 'vitest'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'

// Регресс 12edd9a7 (стратегия "бандл должен исполняться"): собираем src/app.js in-memory тем же
// пайплайном, что gulpfile merge() (без минификации/записи на диск), и исполняем IIFE в vm со
// стабами браузера. На дереве с Platform.is() на верхнем уровне params.js это красный:
// TypeError: Cannot read properties of undefined (reading 'get') в get()/is() из тела params.
// Длительность: rollup-сборка ~10-20с (тест идёт внутри npm test, не исключён — решение по
// длительности из брифа). Стабы — "chainable": любое неизвестное свойство возвращает функцию,
// которая возвращает себя; реальные баги (чтение из undefined) при этом пробиваются как обычные
// TypeError, имитация не глушит их.
const require = createRequire(import.meta.url)
const REPO = path.resolve(new URL('..', import.meta.url).pathname)

function chain() {
    const fn = function(){}
    const p = new Proxy(fn, {
        get(t, prop){
            if(prop === Symbol.toPrimitive || prop === 'valueOf') return ()=>0
            if(prop === 'toString') return ()=>''
            if(prop === 'length') return 0
            if(!(prop in t)) t[prop] = chain()
            return t[prop]
        },
        set(t, prop, v){ t[prop] = v; return true },
        apply(){ return p },
    })
    return p
}

function browserContext(){
    const store = {}
    const window = {
        location: {protocol: 'https:', href: 'https://lampa.test/index.html', host: 'lampa.test', hostname: 'lampa.test', search: '', hash: '', origin: 'https://lampa.test', assign(){}, replace(){}},
        localStorage: {getItem: k => (k in store ? store[k] : null), setItem: (k,v)=>{store[k]=String(v)}, removeItem: k=>{delete store[k]}, clear(){}, key: ()=>null, length: 0},
        sessionStorage: {getItem: ()=>null, setItem(){}, removeItem(){}},
        navigator: {userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) Version/17.0 Safari/605.1.15', appVersion: '5.0', language: 'ru', languages: ['ru'], onLine: true, hardwareConcurrency: 4, platform: 'MacIntel', clipboard: chain(), connection: chain(), mediaDevices: chain(), getBattery: ()=>new Promise(()=>{})},
        innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 2,
        screen: {width: 1920, height: 1080, availWidth: 1920, availHeight: 1080},
        addEventListener(){}, removeEventListener(){}, matchMedia: ()=>({matches: false, addListener(){}, addEventListener(){}, removeEventListener(){}, media: ''}),
        requestAnimationFrame: ()=>0, cancelAnimationFrame(){},
        setTimeout: ()=>0, clearTimeout: ()=>{}, setInterval: ()=>0, clearInterval: ()=>{},
        history: {pushState(){}, replaceState(){}, state: null},
        indexedDB: undefined, chrome: undefined,
    }
    window.self = window
    window.top = window
    window.parent = window

    const jq = chain()

    // глобалы vendored-скриптов, которые в браузере кладёт index.html (jquery/scrollbar/navigator/keypad/notify)
    const vender = { Navigator: chain(), Keypad: chain(), Scrollbar: chain(), Notify: chain() }

    const context = {
        window,
        $: jq, jQuery: window.$ = jq,
        console: {log(){}, warn(){}, error(){}},
        navigator: window.navigator, location: window.location,
        localStorage: window.localStorage, sessionStorage: window.sessionStorage,
        setTimeout: window.setTimeout, clearTimeout: window.clearTimeout,
        setInterval: window.setInterval, clearInterval: window.clearInterval,
        requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame,
        Promise, URL, URLSearchParams, Blob: class{}, File: class{}, Image: chain(),
        XMLHttpRequest: class { open(){} send(){} setRequestHeader(){} abort(){} getAllResponseHeaders(){ return '' } },
        WebSocket: class { send(){} close(){} },
        Worker: class { postMessage(){} terminate(){} addEventListener(){} },
        fetch: () => new Promise(()=>{}),
        crypto: globalThis.crypto,
        matchMedia: window.matchMedia,
        MutationObserver: class { observe(){} disconnect(){} },
        ResizeObserver: class { observe(){} unobserve(){} disconnect(){} },
        IntersectionObserver: class { observe(){} unobserve(){} disconnect(){} },
        Event: class{}, CustomEvent: class{ constructor(t,o){ this.type=t; Object.assign(this,o||{}) } },
        TextEncoder, TextDecoder, ImageData: class{}, Path2D: chain(), OffscreenCanvas: chain(),
        Element: class {}, Node: class {}, HTMLElement: class {},
        DOMParser: class { parseFromString(){ return chain() } },
        XMLSerializer: class { serializeToString(){ return '' } },
        FileReader: class { readAsText(){} readAsDataURL(){} addEventListener(){} },
        AudioContext: function(){ return chain() }, webkitAudioContext: function(){ return chain() },
        document: {
            documentElement: chain(), head: chain(), body: chain(), cookie: '', hidden: false, visibilityState: 'visible',
            createElement: ()=>chain(), createElementNS: ()=>chain(), createTextNode: ()=>chain(),
            querySelector: ()=>chain(), querySelectorAll: ()=>[], getElementById: ()=>chain(),
            addEventListener(){}, removeEventListener(){}, execCommand(){ return false },
            fonts: chain(),
        },
    }
    context.globalThis = context
    Object.assign(context, vender)
    Object.assign(window, vender)
    window.XMLHttpRequest = context.XMLHttpRequest
    window.Element = context.Element
    window.Node = context.Node
    window.HTMLElement = context.HTMLElement
    window.Image = context.Image

    return context
}

async function buildIIFE(){
    const rollup = require('rollup')
    const babel = require('@rollup/plugin-babel').babel
    const commonjs = require('@rollup/plugin-commonjs')
    const nodeResolve = require('@rollup/plugin-node-resolve').nodeResolve
    const worker = require('rollup-plugin-web-worker-loader')

    const bundle = await rollup.rollup({
        input: path.join(REPO, 'src/app.js'),
        plugins: [
            babel({ babelHelpers: 'bundled', presets: ['@babel/preset-env'] }),
            commonjs(),
            nodeResolve(),
            worker(),
        ],
        onwarn(){},
    })
    const { output } = await bundle.generate({ format: 'iife' })
    return output[0].code
}

describe('bundle boot evaluation (IIFE smoke)', ()=>{
    it('the real bundle evaluates to the bootstrap without throwing', async ()=>{
        const code = await buildIIFE()
        const context = browserContext()

        expect(() => vm.runInNewContext(code, context, {filename: 'lampa-bundle.js'})).not.toThrow()

        // бутстрап достигнут: app.js initClass() вешает window.Lampa при исполнении модулей
        expect(typeof context.window.Lampa).toBe('object')
        expect(context.window.Lampa.Storage).toBeTruthy()
    }, 180000)
}, 180000)
