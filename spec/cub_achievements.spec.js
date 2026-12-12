import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

function harness(flags, saved){
    const config=loadBrowserModule('src/custom/config.js',{window:{LampaRuntimeConfig:flags}})
    const permit={access:true,sync:true,account:{id:5,token:'fixture',profile:{id:7}},user:{}}
    Object.defineProperty(permit,'profile',{get:()=>permit.account.profile})
    Object.defineProperty(permit,'token',{get:()=>permit.account.token})
    const follow=vi.fn()
    const store={get:vi.fn((key,fallback)=>key==='account_achievements_queue' ? saved : fallback),set:vi.fn(),listener:{follow}}
    const api={load:vi.fn(()=>Promise.resolve({secuses:true,achievements:[]}))}
    const player={opened:vi.fn(()=>false),listener:{follow:vi.fn()}}
    const socket={listener:{follow:vi.fn()}}
    const bell={push:vi.fn()}
    const setTimeout=vi.fn()
    const feature=loadBrowserModule('src/core/account/achievements.js',{
        CustomConfig:config,Api:api,Permit:permit,Storage:store,Player:player,Socket:socket,Bell:bell,
        Subscribe:()=>({send:vi.fn()}),setTimeout,clearTimeout:vi.fn()
    })
    return {feature,store,follow,player,socket,api,permit,bell,setTimeout}
}

const active={cubTelemetryEnabled:true,cubAchievementsEnabled:true}
const queue={owner:'5_7',queue:{speed:2}}
const notice={type:'achievement',profile:7,achievement:{code:'fixture',level:1,max:1}}

describe('optional CUB achievement traffic',()=>{
    it.each([{}, {cubTelemetryEnabled:true}, {cubAchievementsEnabled:true}])('does not start I/O without both consents: %j', flags=>{
        const {feature,store,follow,player,socket,api,bell,setTimeout}=harness(flags,queue)
        const denied=vi.fn()
        feature.init()
        feature.event('skip')
        feature.finish('movie_101')
        feature.receive(notice)
        feature.flush()
        feature.list(vi.fn(),denied)
        feature.friend(77,vi.fn(),denied)
        for(const spy of [store.get,store.set,follow,player.listener.follow,socket.listener.follow,api.load,bell.push,setTimeout]) expect(spy).not.toHaveBeenCalled()
        expect(denied).toHaveBeenCalledTimes(2)
    })

    it('can send queued player events, finish, and explicit reads only when opted in',()=>{
        const {feature,api,player,permit}=harness(active,queue)
        feature.init()
        player.opened.mockReturnValue(true)
        feature.event('subtitles')
        feature.flush()
        expect(api.load).not.toHaveBeenCalled()
        player.opened.mockReturnValue(false)
        feature.flush()
        expect(api.load).toHaveBeenCalledWith('achievements/event',{},expect.objectContaining({events:'[{"type":"speed","count":2},{"type":"subtitles","count":1}]'}))
        permit.sync=false
        feature.finish('movie_101')
        expect(api.load).toHaveBeenCalledTimes(1)
        permit.sync=true
        feature.finish('movie_101')
        feature.list(vi.fn())
        feature.friend(42,vi.fn())
        expect(api.load.mock.calls.map(args=>args[0])).toEqual(['achievements/event','history/finish',expect.stringMatching(/^achievements\/list\?/),expect.stringMatching(/^friends\/achievements\?/)])
    })

    it.each([500,403])('never writes or clears the new profile queue after old request fails (%s)',async code=>{
        const {feature,api,permit,follow,store}=harness(active,queue)
        let reject
        api.load.mockImplementationOnce(()=>new Promise((resolve,failure)=>{reject=failure}))
        feature.init()
        feature.flush()
        permit.account={id:5,profile:{id:8}}
        follow.mock.calls[0][1]({name:'account'})
        feature.event('skip')
        store.set.mockClear()
        reject({decode_code:code})
        await new Promise(resolve=>setImmediate(resolve))
        expect(store.set).not.toHaveBeenCalled()
        feature.flush()
        expect(api.load).toHaveBeenLastCalledWith('achievements/event',{},expect.objectContaining({events:'[{"type":"skip","count":1}]'}))
    })

    it.each([5,undefined])('does not deliver an earlier profile list after switching profiles (account ID %s)',async id=>{
        const {feature,api,permit,follow}=harness(active)
        permit.account={id,token:'fixture',profile:{id:7}}
        let respond
        api.load.mockImplementationOnce(()=>new Promise(resolve=>{respond=resolve}))
        const done=vi.fn(), fail=vi.fn()
        feature.init()
        feature.list(done,fail)
        permit.account={id,token:'fixture',profile:{id:8}}
        follow.mock.calls[0][1]({name:'account'})
        respond({secuses:true,achievements:[{code:'private-profile-data'}]})
        await new Promise(resolve=>setImmediate(resolve))
        expect(done).not.toHaveBeenCalled()
        expect(fail).toHaveBeenCalledWith({decode_code:403})
    })
})
