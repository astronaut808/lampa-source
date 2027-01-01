import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest'
import Module from 'module'

vi.mock('../src/core/storage/storage', () => ({default: {field: () => '/usr/bin/vlc'}}))
vi.mock('../src/interaction/noty', () => ({default: {show: vi.fn()}}))
vi.mock('../src/core/lang', () => ({default: {translate: (s) => s}}))
vi.mock('../src/interaction/timeline', () => ({default: {view: (hash, t) => t}}))

import ExternalPlayer from '../src/core/externalPlayer'

// Аудит 2027-01 3.6a: 'close' и 'exit' вешали один handleProcessClose дважды на процесс
// Аудит 2027-01 3.6b: статический пароль VLC по умолчанию ('123456') подбираем локально
const originalLoad = Module._load
let procs

beforeEach(() => {
    procs = []
    vi.useFakeTimers()
    Module._load = function (request, ...rest) {
        if (request === 'fs') return {existsSync: () => true}
        if (request === 'child_process') return {
            spawn: (cmd, args) => {
                const handlers = {}
                procs.push({cmd, args, handlers, emit: (name, ...a) => handlers[name] && handlers[name](...a)})
                return {on: (name, fn) => {handlers[name] = fn}}
            }
        }
        return originalLoad.call(this, request, ...rest)
    }
})

afterEach(() => {
    ExternalPlayer.stopTimecodePolling()
    Module._load = originalLoad
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

function passwordArg(proc){
    return proc.args.find(a => a.startsWith('--http-password='))
}

describe('ExternalPlayer VLC (аудит 2027-01 3.6)', () => {
    test('registers a single process-end handler and saves the timecode once', async () => {
        vi.stubGlobal('fetch', () => Promise.resolve({ok: true, json: () => ({time: 120, length: 300, state: 'playing'})}))

        const handler = vi.fn()
        ExternalPlayer.openPlayer('http://ts/1', {timeline: {hash: 'h1', handler}}, {type: 'vlc'})
        await vi.advanceTimersByTimeAsync(2100)

        const proc = procs[0]
        // Node шлёт 'exit' и затем 'close' — обработчик должен висеть только на 'close'
        expect(Object.keys(proc.handlers).sort()).toEqual(['close', 'error'])

        proc.emit('exit', 0)
        proc.emit('close', 0)

        expect(handler).toHaveBeenCalledTimes(1)
        expect(handler).toHaveBeenCalledWith(40, 120, 300)
    })

    test('default VLC password is random per launch, not the static 123456', () => {
        ExternalPlayer.openPlayer('http://ts/1', {}, {type: 'vlc'})
        ExternalPlayer.openPlayer('http://ts/2', {}, {type: 'vlc'})

        expect(passwordArg(procs[0])).not.toBe('--http-password=123456')
        expect(passwordArg(procs[0])).not.toBe(passwordArg(procs[1]))
        expect(passwordArg(procs[1]).length).toBeGreaterThan('--http-password='.length + 4)
    })

    test('an explicitly configured password still flows through unchanged', () => {
        ExternalPlayer.openPlayer('http://ts/1', {}, {type: 'vlc', password: 'secret'})
        expect(passwordArg(procs[0])).toBe('--http-password=secret')
    })
})
