import {describe,expect,it} from 'vitest'
import {vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Subscribe from '../src/utils/subscribe'
import Cache from '../src/utils/cache'

const DAY = 864e5

// Курсорный фейк IndexedDB по seam storage_transaction_compatibility: вручную дёргаем onsuccess открытия,
// курсор сам «пашется» микротасками, delete пишет в stats.
function fakeDB(rows, stats){
    let request = {}

    let db = {
        objectStoreNames: {contains: ()=>false},

        transaction(names){
            stats.transactions++

            let table = rows[names[0]] || {}
            let keys = Object.keys(table)

            let store = {
                openCursor(){
                    stats.cursors++

                    let cursorRequest = {}
                    let i = 0

                    let pump = ()=>Promise.resolve().then(()=>{
                        let key = keys[i++]

                        if(key === undefined) return cursorRequest.onsuccess({target:{result:null}})

                        cursorRequest.onsuccess({target:{result:{
                            key,
                            value: table[key],
                            continue: pump,
                        }}})
                    })

                    Object.defineProperty(cursorRequest, 'onsuccess', {
                        configurable: true,
                        enumerable: true,
                        set(fn){
                            Object.defineProperty(cursorRequest, 'onsuccess', {value: fn, writable: true, configurable: true, enumerable: true})
                            pump()
                        },
                    })

                    return cursorRequest
                },

                delete(key){
                    stats.deletes.push(key)
                    delete table[key]
                },
            }

            return {objectStore: ()=>store}
        },
    }

    return {request, db}
}

function seed(){
    let now = Date.now()

    return {
        request_old:        {key: 'request_old',        value: '1', time: now - 31 * DAY},
        request_fresh:      {key: 'request_fresh',      value: '2', time: now},
        account_bookmarks_1: {key: 'account_bookmarks_1', value: '3', time: now - 400 * DAY},
        request_no_time:    {key: 'request_no_time',    value: '4'},
    }
}

async function opened(rules){
    let rows  = {other: seed()}
    let stats = {transactions: 0, cursors: 0, deletes: []}
    let {request, db} = fakeDB(rows, stats)

    const DB = loadBrowserModule('src/utils/db.js', {
        Subscribe,
        console: {log: vi.fn()},
        Promise,
        Date,
        window: {indexedDB: {open: ()=>request}},
    })

    let instance = rules === undefined ? new DB('cache', ['other'], 7) : new DB('cache', ['other'], 7, rules)

    let ready = instance.openDatabase()

    request.onsuccess({target: {result: db}})

    await ready

    // курсор пашется микротасками — даём ему стечь
    for(let i = 0; i < 10; i++) await Promise.resolve()

    return {instance, rows, stats, request, db}
}

describe('indexeddb prune', ()=>{
    it('даёт правилу: старый request-кеш удалён, остальное на месте', async ()=>{
        const {rows, stats} = await opened([{store: 'other', prefix: 'request_', days: 30}])

        expect(stats.deletes).toEqual(['request_old'])
        expect(Object.keys(rows.other).sort()).toEqual(['account_bookmarks_1', 'request_fresh', 'request_no_time'].sort())
    })

    it('без правил prune таблица курсором не трогает вообще', async ()=>{
        const {stats} = await opened(undefined)

        expect(stats.transactions).toBe(0)
        expect(stats.cursors).toBe(0)
        expect(stats.deletes).toEqual([])
    })

    it('один проход на запуск: повторное открытие не чистит заново', async ()=>{
        const {stats, request, db} = await opened([{store: 'other', prefix: 'request_', days: 30}])

        expect(stats.cursors).toBe(1)

        // повторное срабатывание onsuccess открытия (developer.js может позвать openDatabase снова)
        request.onsuccess({target: {result: db}})

        for(let i = 0; i < 10; i++) await Promise.resolve()

        expect(stats.cursors).toBe(1)
    })

    it('Cache чистит только request-кеш в other', ()=>{
        expect(Cache.prune).toEqual([{store: 'other', prefix: 'request_', days: 30}])
    })
})
