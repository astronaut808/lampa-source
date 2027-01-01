import {afterEach,describe,expect,it,vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Subscribe from '../src/utils/subscribe'
import Arrays from '../src/utils/arrays'

afterEach(()=>vi.useRealTimers())

function harness(enabled=true){
    const requests=[],writes=vi.fn(),nodes=new Map(),bells=vi.fn()
    const CustomConfig={cubFriendsEnabled:enabled},window={lampa_settings:{account_use:true,disable_features:{friends:false}}}
    const Permit={token:'fixture',account:{token:'fixture',profile:{id:7}},access:true,sync:true,profile:{id:7}}
    const Request=loadBrowserModule('src/utils/reguest.js',{
        Subscribe,Arrays,Storage:{field:()=>false},Manifest:{cub_domain:'cub.invalid',cub_mirrors:[]},
        Hosts:{parse:()=>null,pick:()=>null,replace:url=>url,success:()=>{},fail:()=>{}},Mirrors:{connected:()=>true},Platform:{is:()=>false},Date,console,
        Lampa:{Listener:{send:vi.fn()}},$:{ajax:options=>requests.push(options)}
    })
    const Storage={get:(_,fallback)=>fallback,set:writes,listener:Subscribe()}
    const Api=loadBrowserModule('src/core/account/api.js',{
        Reguest:Request,Permit,Arrays,Storage,CustomConfig,window,
        Utils:{protocol:()=> 'https://'},Manifest:{cub_domain:'cub.invalid'}
    })
    let cancel
    const Loading={start:fn=>{cancel=fn},stop:vi.fn()}
    const Modal={open:vi.fn(),close:vi.fn()}
    function node(key){
        if(nodes.has(key))return nodes.get(key)
        const value={0:{},events:{},find:selector=>node(key+selector),
            on(event,callback){this.events[event]=callback;return this},
            text(){return this},toggleClass(){return this},removeClass(){return this},addClass(){return this},append(){return this}}
        nodes.set(key,value)
        return value
    }
    const Friends=loadBrowserModule('src/core/account/friends.js',{
        Api,Reguest:Request,Permit,CustomConfig,window,Storage,Loading,Modal,
        Utils:{onceInit:fn=>fn,clearCard:x=>x,protocol:()=> 'https://',imgLoad:vi.fn()},
        Manifest:{cub_domain:'cub.invalid'},Controller:{enabled:()=>({name:'content'}),toggle:vi.fn()},
        Lang:{translate:key=>key==='friends_recommend_skipped' ? 'Skipped: {list}' : key},
        WatchInfo:{plural:()=> 'friends'},Template:{get:key=>node(key)},
        Bell:{push:bells},Noty:{show:vi.fn()},setTimeout,clearTimeout
    })
    return {Api,Friends,Permit,CustomConfig,Storage,requests,Loading,Modal,nodes,bells,cancel:()=>cancel()}
}

describe('optional Friends integration',()=>{
    it.each([false,true])('advertises friend notices only after explicit opt-in: %s',async enabled=>{
        const s=harness(enabled),done=vi.fn()
        s.Api.notices(done)
        expect(s.requests[0].url.includes('with=friend_recommend')).toBe(enabled)
        s.requests[0].success({secuses:true,notice:[]},'success',{status:200})
        await Promise.resolve()
        expect(done).toHaveBeenCalledWith([])
    })

    it.each(['show','recommend'])('cancelling %s leaves a real pending account write functional and ignores its late list',async action=>{
        vi.useFakeTimers()
        const s=harness()
        const settled=vi.fn()
        s.Api.load('bookmarks/add',{}, {card_id:101}).then(settled)
        if(action==='show')s.Friends.show()
        else s.Friends.recommend({id:101,title:'Fixture'})
        expect(s.requests).toHaveLength(2)
        s.cancel()
        s.requests[0].success({secuses:true},'success',{status:200})
        s.requests[1].success({secuses:true,friends:[]},'success',{status:200})
        await Promise.resolve();await Promise.resolve()
        expect(settled).toHaveBeenCalledWith({secuses:true})
        expect(s.Modal.open).not.toHaveBeenCalled()
        expect(s.Loading.stop).toHaveBeenCalledOnce()
    })

    it('renders skipped remote names as text rather than active HTML',async()=>{
        vi.useFakeTimers()
        const s=harness()
        s.Friends.recommend({id:101,title:'Fixture'})
        s.requests[0].success({secuses:true,friends:[{friend_id:1,name:'Fixture',online:true,accepts_recommendations:1}]},'success',{status:200})
        await Promise.resolve();await Promise.resolve()
        expect(s.Modal.open).toHaveBeenCalledOnce()
        s.nodes.get('friend_recommend.friend-recommend__all').events['hover:enter']()
        s.Modal.open.mock.calls[0][0].buttons[0].onSelect()
        expect(s.requests[1].url).toContain('friends/recommend')
        s.requests[1].success({secuses:true,sent:[],skipped:[{name:'<img src=x onerror=alert(1)>',reason:'repeat'}]},'success',{status:200})
        await Promise.resolve();await Promise.resolve()
        const message=s.bells.mock.calls[0][0].text
        expect(message).toContain('&lt;img src=x onerror=alert(1)&gt;')
        expect(message).not.toContain('<img')
    })
})

describe('friend notices default-off ingestion',()=>{
    async function notices(enabled){
        const callbacks=[],Socket={listener:Subscribe()},cache=[
            {title:'Cached friend',data:{type:'friend_recommend'}},
            {title:'Cached reply',data:{type:'discuss_reply'}}
        ]
        const tmdb=vi.fn(),Bell={push:vi.fn()}
        const NoticeCub=loadBrowserModule('src/interaction/notice/cub.js',{
            CustomConfig:{cubFriendsEnabled:enabled},NoticeClass:class{},
            Storage:{get:()=>0,listener:Subscribe()},Socket,
            Cache:{getData:()=>Promise.resolve(cache),rewriteData:vi.fn()},
            Permit:{sync:true,access:true,profile:{id:7}},
            Account:{Api:{notices:fn=>callbacks.push(fn)}},
            Timer:{add:vi.fn()},Notice:{drawCount:vi.fn()},
            Api:{sources:{tmdb:{get:tmdb}}},Lang:{translate:x=>x,selected:()=>true},
            Utils:{protocol:()=> 'https://'},Manifest:{cub_domain:'cub.invalid'},Bell
        })
        const instance=new NoticeCub()
        await Promise.resolve()
        return {instance,callbacks,Socket,tmdb,Bell}
    }

    it.each([false,true])('filters cached, HTTP and socket friend notifications: enabled=%s',async enabled=>{
        const s=await notices(enabled)
        expect(s.instance.notices.some(item=>item.data.type==='friend_recommend')).toBe(enabled)
        s.callbacks[0]([{time:1,data:JSON.stringify({type:'friend_recommend',card:{id:101,title:'Fixture',overview:'Present'}})}])
        expect(s.instance.notices).toHaveLength(enabled ? 1 : 0)
        s.Socket.listener.send('message',{method:'notice',data:{events:[{type:'friend_recommend',profile:7}]}})
        expect(s.callbacks).toHaveLength(enabled ? 2 : 1)
        expect(s.tmdb).not.toHaveBeenCalled()
        s.Socket.listener.send('message',{method:'notice',data:{events:[{type:'discuss_reply',profile:7,text:'Reply'}]}})
        expect(s.Bell.push).toHaveBeenCalledOnce()
        expect(s.callbacks).toHaveLength(enabled ? 3 : 2)
    })
})
