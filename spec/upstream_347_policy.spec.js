import {afterEach, describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Subscribe from '../src/utils/subscribe'

afterEach(()=>vi.useRealTimers())

const config = runtime=>loadBrowserModule('src/custom/config.js', {window:{LampaRuntimeConfig:runtime || {}}})

function presence(runtime = {}){
    const Player = {listener:Subscribe(), opened:()=>true}
    const Socket = {send:vi.fn()}
    const module = loadBrowserModule('src/core/account/watching.js', {
        CustomConfig:config(runtime), Player, Socket,
        Permit:{token:'fixture'}, Video:{verifyTube:()=>false}, Activity:{active:()=>({})},
        window:{lampa_settings:{account_use:true,disable_features:{friends:false}}},
        setInterval,clearInterval
    })
    module.init()
    return {Player,Socket,start:()=>Player.listener.send('start',{
        url:'http://media.invalid/film.m3u8',card:{id:101,title:'Fixture',source:'tmdb'}
    })}
}

describe('3.4.7 privacy boundaries', ()=>{
    it.each([undefined,false,'true','false',1])('requires literal opt-in for every new optional mechanism: %s', value=>{
        const c = config({cubFriendsEnabled:value,cubPresenceEnabled:value,externalTorrentAudioEnabled:value,playerSuspendOnScreensaverEnabled:value})
        for(const key of ['cubFriendsEnabled','cubPresenceEnabled','externalTorrentAudioEnabled','playerSuspendOnScreensaverEnabled']) expect(c[key]).toBe(false)
    })

    it.each([{}, {cubTelemetryEnabled:true}, {cubFriendsEnabled:true}])('does not register presence listeners or send heartbeats by default: %j', runtime=>{
        vi.useFakeTimers()
        const s = presence(runtime)
        s.start()
        vi.advanceTimersByTime(240000)
        s.Player.listener.send('close')
        expect(s.Socket.send).not.toHaveBeenCalled()
        expect(vi.getTimerCount()).toBe(0)
    })

    it('positive control sends presence and heartbeat only after separate opt-in, and stops on close', ()=>{
        vi.useFakeTimers()
        const s = presence({cubPresenceEnabled:true})
        s.start()
        vi.advanceTimersByTime(120000)
        expect(s.Socket.send).toHaveBeenCalledTimes(2)
        expect(s.Socket.send.mock.calls[0]).toEqual(['watching',{params:{method:'movie',id:101,title:'Fixture',img:''}}])
        s.Player.listener.send('close')
        expect(s.Socket.send).toHaveBeenLastCalledWith('watching',{params:{stop:true}})
        vi.advanceTimersByTime(240000)
        expect(s.Socket.send).toHaveBeenCalledTimes(3)
    })

    function socket(runtime){
        let wire
        const timers = []
        class WebSocket {
            constructor(){wire=this;this.readyState=1;this.send=vi.fn()}
            addEventListener(){}
        }
        const module = loadBrowserModule('src/core/socket.js', {
            CustomConfig:config(runtime), Subscribe,
            Utils:{uid:()=> 'fixture',capitalizeFirstLetter:x=>x},
            Platform:{is:()=>false,get:()=> 'vidaa'},
            Manifest:{soc_mirrors:['socket.invalid']},
            Storage:{field:()=> 'fixture-device',get:()=>({})},
            Account:{hasPremium:()=>false},Timer:{add:(_,callback)=>timers.push(callback)},
            Markers:{pass:vi.fn()}, window:{lampa_settings:{socket_use:true}},
            navigator:{userAgent:'fixture'},WebSocket,setTimeout,clearTimeout,console
        })
        module.init()
        return {module,wire,timers}
    }

    it('blocks direct/queued watching at the real socket boundary, while allowing required sync methods', ()=>{
        vi.useFakeTimers()
        const s = socket({})
        const observed = vi.fn()
        s.module.listener.follow('send',observed)
        s.module.send('watching',{params:{id:101}})
        s.wire.readyState=0
        s.module.send('watching',{params:{id:102}})
        s.module.send('check_token',{})
        s.wire.readyState=1
        s.timers[0]()
        s.module.send('timeline',{time:10})
        s.module.send('bookmarks',{})
        expect(s.wire.send.mock.calls.map(([raw])=>JSON.parse(raw).method)).toEqual(['check_token','timeline','bookmarks'])
        expect(observed.mock.calls.map(([event])=>event.method)).not.toContain('watching')
    })

    it('positive control observes an explicitly enabled watching socket frame', ()=>{
        vi.useFakeTimers()
        const s = socket({cubPresenceEnabled:true})
        s.module.send('watching',{params:{id:101}})
        expect(JSON.parse(s.wire.send.mock.calls[0][0]).method).toBe('watching')
    })

    it('does not initialize Friends or expose recommendations when disabled', ()=>{
        const unexpected = vi.fn(()=>{throw new Error('disabled friends touched browser I/O')})
        const module = loadBrowserModule('src/core/account/friends.js',{
            CustomConfig:config(),Utils:{onceInit:fn=>fn}, $:unexpected,
            Reguest:class{clear(){}},
            Permit:{token:'fixture'},window:{lampa_settings:{account_use:true,disable_features:{friends:false}}}
        })
        module.init();module.show();module.recommend({id:101})
        expect(module.canRecommend({id:101})).toBe(false)
        expect(unexpected).not.toHaveBeenCalled()
    })

    it('disabled ad entry points never obtain an advertising ID, persist an identifier or load a SDK', async()=>{
        const getAdvertisingId = vi.fn(()=> '12345678-1234-1234-1234-123456789012')
        const Storage = {get:vi.fn(),set:vi.fn()}
        const scripts = vi.fn(), log=vi.fn()
        let enabled=false
        const module = loadBrowserModule('src/interaction/advert/ima.js',{
            shouldInitializeBuiltinAds:()=>enabled,AndroidJS:{getAdvertisingId},Storage,
            Utils:{putScriptAsync:scripts},console:{log,error:log},window:{}
        })
        expect(module.getGuid()).toBe('');expect(module.getUid()).toBe('')
        expect(module.buildUrl('http://ads.invalid/{GUID}')).toBe('')
        await expect(module.loadSDK(3)).rejects.toThrow('Builtin ads disabled')
        await expect(module.loadSDK2()).rejects.toThrow('Builtin ads disabled')
        await expect(module.loadSDK3()).rejects.toThrow('Builtin ads disabled')
        expect(getAdvertisingId).not.toHaveBeenCalled()
        expect(Storage.get).not.toHaveBeenCalled();expect(Storage.set).not.toHaveBeenCalled()
        expect(scripts).not.toHaveBeenCalled()
        enabled=true
        expect(module.getGuid()).toBe('12345678-1234-1234-1234-123456789012')
        expect(getAdvertisingId).toHaveBeenCalledOnce()
        expect(log).not.toHaveBeenCalled()
    })
})

describe('public request compatibility and metrics', ()=>{
    it('retains legacy success events, callback hooks, response status and cache origin', ()=>{
        const events=[],before=vi.fn(),after=vi.fn(),success=vi.fn()
        const Request = loadBrowserModule('src/utils/reguest.js',{
            Subscribe,Arrays:{extend:(target,source)=>Object.assign(target,source)},
            Storage:{field:()=>false},Manifest:{cub_mirrors:[],cub_domain:'cub.invalid'},
            Hosts:{parse:()=>null,pick:()=>null,replace:url=>url,success:()=>{},fail:()=>{}},Mirrors:{connected:()=>true},Platform:{is:()=>false},Date,console,
            Lampa:{Listener:{send:(name,data)=>events.push({name,data})}},
            $:{ajax:options=>options.success({fixture:true},'success',{status:206})}
        })
        new Request().silent('http://media.invalid/fixture',success,vi.fn(),false,{before_complite:before,after_complite:after})
        expect(before).toHaveBeenCalledOnce();expect(success).toHaveBeenCalledOnce();expect(after).toHaveBeenCalledOnce()
        expect(events.find(event=>event.name==='request_secuses').data).toMatchObject({status:206,fromcache:false,data:{fixture:true}})
    })
})
