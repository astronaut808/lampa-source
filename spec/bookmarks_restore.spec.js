import {expect, test, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module.js'

function deferred(){
    let resolve
    let reject
    let promise = new Promise((ok, fail)=>{ resolve = ok; reject = fail })

    return {promise, resolve, reject}
}

function bookmarksModule(load){
    let changed = vi.fn()
    let socket = vi.fn()
    let permit = {sync: true, token: 'account-a', profile: {id: 'profile-a'}, account: {token: 'account-a', profile: {id: 'profile-a'}}}
    let cache = {
        getDataAnyCase: vi.fn(()=>Promise.resolve({version: 1, time: Date.now()})),
        getData: vi.fn(()=>Promise.resolve([])),
        rewriteData: vi.fn(()=>Promise.resolve())
    }
    let module = loadBrowserModule('src/core/account/bookmarks.js', {
        Permit: permit,
        Api: {load},
        Cache: cache,
        Socket: {send: socket},
        Lampa: {Listener: {send: changed}},
        Favorite: {listener: {follow: ()=>{}}},
        Listener: {follow: ()=>{}},
        Storage: {listener: {follow: ()=>{}}},
        Timer: {add: ()=>{}},
        LoadingProgress: {status: ()=>{}},
        WebWorker: {utils: (data, call)=>call({data: []})},
        Arrays: {isArray: Array.isArray, decodeJson: JSON.parse, remove: (rows, item)=>rows.splice(rows.indexOf(item), 1), insert: (rows, index, item)=>rows.splice(index, 0, item)},
        Utils: {clearCard: (card)=>card, shortText: (text)=>text, onceInit: fn=>fn},
        Platform: {is: ()=>false},
        Noty: {},
        Lang: {}
    })

    return {module, permit, cache, socket, changed}
}

test('восстановление ждёт локальную синхронизацию, затем посылает одно оповещение', async ()=>{
    let load = vi.fn((path)=>{
        if(path == 'history/restore') return Promise.resolve({restored: 2})
        if(path.startsWith('bookmarks/changelog')) return Promise.resolve({version: 2, changelog: []})
    })
    let {module, socket, changed} = bookmarksModule(load)

    await expect(module.restore()).resolves.toEqual({restored: 2})
    expect(load.mock.calls.map(call=>call[0])).toEqual(['history/restore', 'bookmarks/changelog?since=1'])
    expect(socket).toHaveBeenCalledTimes(1)
    expect(changed).toHaveBeenCalledWith('state:changed', {target: 'favorite', reason: 'read'})
})

test('direct API calls require active CUB synchronization', async ()=>{
    let load=vi.fn()
    let {module,permit}=bookmarksModule(load)
    permit.sync=false
    await expect(module.restore()).rejects.toEqual({stale:true})
    await expect(module.trash()).rejects.toEqual({stale:true})
    expect(load).not.toHaveBeenCalled()
})

test('ошибка локальной синхронизации не маскируется успешным восстановлением', async ()=>{
    let load = vi.fn((path)=>path == 'history/restore' ? Promise.resolve({restored: 2}) : Promise.reject(new Error('offline')))
    let {module, socket, changed} = bookmarksModule(load)

    await expect(module.restore(module.context())).rejects.toEqual({sync: true})
    expect(socket).not.toHaveBeenCalled()
    expect(changed).not.toHaveBeenCalled()
})

test('смена аккаунта до позднего changelog отменяет побочные эффекты', async ()=>{
    let changelog = deferred()
    let load = vi.fn((path)=>path == 'history/restore' ? Promise.resolve({restored: 2}) : changelog.promise)
    let {module, permit, socket, changed, cache} = bookmarksModule(load)
    let operation = module.restore(module.context())

    await new Promise(resolve=>setImmediate(resolve))
    expect(load).toHaveBeenLastCalledWith('bookmarks/changelog?since=1')
    permit.token = 'account-b'
    permit.account = {token: 'account-b', profile: {id: 'profile-b'}}
    permit.profile = permit.account.profile
    changelog.resolve({version: 2, changelog: []})

    await expect(operation).rejects.toEqual({sync: true})
    expect(socket).not.toHaveBeenCalled()
    expect(changed).not.toHaveBeenCalled()
    expect(cache.rewriteData).not.toHaveBeenCalled()
})

test('старый update(callback) по-прежнему завершает callback', async ()=>{
    let load = vi.fn(()=>Promise.resolve({version: 2, changelog: []}))
    let {module} = bookmarksModule(load)
    let callback = vi.fn()

    module.update(callback)
    await new Promise(resolve=>setImmediate(resolve))
    expect(callback).toHaveBeenCalledWith()
})

test('устаревший tracker восстановления не подменяет версию следующего профиля', async ()=>{
    let trackerA=deferred(), cacheB=deferred()
    let load=vi.fn(path=>Promise.resolve(path==='history/restore' ? {restored:1} : {version:10,changelog:[]}))
    let {module,permit,cache}=bookmarksModule(load)
    cache.getDataAnyCase.mockReturnValueOnce(trackerA.promise).mockResolvedValueOnce({version:9,time:Date.now()})
    cache.getData.mockReturnValueOnce(cacheB.promise)
    let a=module.restore(module.context())
    let result=expect(a).rejects.toEqual({sync:true})
    await new Promise(resolve=>setImmediate(resolve))
    permit.token='account-b'
    permit.profile={id:'profile-b'}
    permit.account={token:permit.token,profile:permit.profile}
    let b=vi.fn()
    module.update(b)
    await new Promise(resolve=>setImmediate(resolve))
    trackerA.resolve({version:2,time:Date.now()})
    await result
    cacheB.resolve([])
    await new Promise(resolve=>setImmediate(resolve))
    expect(load).toHaveBeenLastCalledWith('bookmarks/changelog?since=9')
    expect(b).toHaveBeenCalledOnce()
})
