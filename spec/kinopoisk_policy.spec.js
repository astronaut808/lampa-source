import {describe,expect,it,vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Keys from '../src/core/tmdb/keys'

function setup({enabled=true,child=false,android=true,version='1.0-484',readOnly=false,demo=false,disabled=false}={}){
    const requests=[],timeouts=[],Permit={child,profile:{age:12}},openBrowser=vi.fn()
    const CustomConfig=loadBrowserModule('src/custom/config.js',{window:{LampaRuntimeConfig:{kinopoiskEnabled:enabled,contentFilteringEnabled:false}}})
    const ContentPolicy=loadBrowserModule('src/custom/content_policy.js',{CustomConfig})
    const globals={CustomConfig,ContentPolicy,Permit,Keys,
        window:{lampa_settings:{disable_features:{kinopoisk:disabled},demo,read_only:readOnly,plugins_use:true}},
        Platform:{is:name=>android&&name==='android'},AndroidJS:{appVersion:()=>version,openBrowser},
        Android:{openBrowser},Utils:{protocol:()=> 'https://',canWatchChildren:()=>true,hash:()=> 'source'},
        Manifest:{cub_domain:'cub.fixture.invalid'},Arrays:{isArray:Array.isArray},
        Reguest:class{timeout(ms){timeouts.push(ms)}silent(url,done,error){requests.push({url,done,error})}},URL
    }
    const service=loadBrowserModule('src/services/kinopoisk.js',globals)
    return {service,requests,timeouts,Permit,globals,openBrowser}
}

describe('optional Kinopoisk service',()=>{
    it.each([undefined,false,'true',1])('requires explicit literal opt-in: %s',enabled=>{
        const s=setup({enabled:enabled===undefined?null:enabled}),ready=vi.fn()
        s.service.init();s.service.ready(ready)
        expect(s.requests).toHaveLength(0)
        expect(ready).toHaveBeenCalledOnce()
        expect(s.service.find({id:101})).toBeNull()
    })
    it.each([{child:true},{android:false},{version:'1.0-483'},{version:null},{readOnly:true},{demo:true},{disabled:true}])('does not fetch when unavailable: %j',options=>{
        const s=setup(options),ready=vi.fn()
        s.service.init();s.service.ready(ready)
        expect(s.requests).toHaveLength(0)
        expect(ready).toHaveBeenCalledOnce()
    })
    it('loads lazily after child to adult switch and makes only one bounded request',()=>{
        const s=setup({child:true}),first=vi.fn(),second=vi.fn()
        s.service.init();s.service.ready(first)
        s.Permit.child=false
        s.service.ready(second);s.service.init()
        expect(first).toHaveBeenCalledOnce()
        expect(second).not.toHaveBeenCalled()
        expect(s.requests).toHaveLength(1)
        expect(s.timeouts).toEqual([10000])
        s.requests[0].done({results:[{id:'101',cat:'movie',url:'https://www.kinopoisk.ru/film/10/'}]})
        expect(second).toHaveBeenCalledOnce()
        expect(s.service.open({id:101})).toBe(true)
        expect(s.openBrowser).toHaveBeenCalledOnce()
        s.Permit.child=true
        expect(s.service.open({id:101})).toBe(false)
        expect(s.service.find({id:101})).toBeNull()
    })
    it.each(['error','empty','malformed'])('releases ready callbacks on %s without impacting cards',kind=>{
        const s=setup(),done=vi.fn()
        s.service.ready(done)
        if(kind==='error')s.requests[0].error()
        else s.requests[0].done(kind==='empty'?{}:{results:[{id:{toString:0},cat:'movie',url:'https://kinopoisk.ru/film/1/'},null]})
        expect(done).toHaveBeenCalledOnce()
        expect(s.service.find({id:101})).toBeNull()
    })
    it('rejects hostile links, prototypes and malformed IDs and accepts only normalized entries',()=>{
        const s=setup(),done=vi.fn()
        s.service.ready(done)
        const invalidUrls=['javascript:alert(1)','http://kinopoisk.ru/film/1','https://evil.test/','https://kinopoisk.ru.evil.test/','https://user:pass@kinopoisk.ru/','//kinopoisk.ru/film/1',{}]
        const entries=invalidUrls.map((url,i)=>({id:200+i,cat:'movie',url}))
        entries.push(...[true,[1],{},'101bad',0,-1,1.5,Number.MAX_SAFE_INTEGER+1].map(id=>({id,cat:'movie',url:'https://kinopoisk.ru/film/1/'})))
        entries.push(JSON.parse('{"id":1,"cat":"__proto__","url":"https://kinopoisk.ru/","movie_101":{"url":"javascript:alert(1)"}}'))
        s.requests[0].done({results:entries})
        expect(done).toHaveBeenCalledOnce()
        expect(s.service.find({id:101})).toBeNull()
        expect(s.service.find({id:'101bad'})).toBeNull()
        expect(s.service.find({source:'kinopoisk',kinopoisk_id:'10bad'})).toBeNull()
        for(let i=0;i<invalidUrls.length;i++)expect(s.service.find({id:200+i})).toBeNull()
    })
    it('normalizes a valid TMDB/Kinopoisk mapping',()=>{
        const s=setup()
        s.service.init()
        s.requests[0].done({results:[{id:'101',cat:'movie',kpid:'10',url:'https://kinopoisk.ru/film/10/'}]})
        expect(s.service.find({id:101})).toEqual({id:101,cat:'movie',kpid:10,url:'https://kinopoisk.ru/film/10/'})
        expect(s.service.find({source:'kinopoisk',kinopoisk_id:10})).toEqual(s.service.find({id:101}))
    })
})

function menuSetup(){
    const s=setup(),show=vi.fn(),dispatch=vi.fn(),removeClass=vi.fn(),emit=vi.fn()
    let ready
    const button={trigger:dispatch,find:()=>({prop:()=>'<svg/>'}),text:()=> 'Astro',data:()=>'',clone(){return this},removeClass(){return this},prop:()=>'<button/>'}
    const collection={length:1,not(){return this},filter(){return this},each(fn){fn.call(button)},trigger:dispatch}
    const Kinopoisk={ready:fn=>{ready=fn},find:()=>s.Permit.child?null:{url:'https://kinopoisk.ru/film/10/'},open:vi.fn()}
    const module=loadBrowserModule('src/components/full/start/buttons.js',{
        ...s.globals,Kinopoisk,Storage:{get:()=>'',set:vi.fn(),field:()=>false},TMDB:{parsePG:()=> '6+'},
        Lang:{translate:x=>x},Select:{show},Controller:{toggle:vi.fn()},$:x=>x
    })
    const owner={card:{id:101,adult:true},emit,html:{find:selector=>selector==='.button--play'?{removeClass}:collection}}
    return {...s,module,owner,show,dispatch,removeClass,emit,Kinopoisk,ready:()=>ready()}
}

describe('nonexclusive source menu',()=>{
    it('offers Astro and Kinopoisk together and preserves the plugin dispatch context',()=>{
        const s=menuSetup(),context={season:2}
        s.module.onWatch.call(s.owner,context)
        const menu=s.show.mock.calls[0][0]
        expect(menu.items.map(x=>x.title)).toContain('Astro')
        expect(menu.items.map(x=>x.title)).toContain('full_watch_kinopoisk')
        menu.onSelect(menu.items[0])
        expect(s.dispatch).toHaveBeenCalledWith('hover:enter',[context])
        menu.items.find(x=>x.title==='full_watch_kinopoisk').onSelect()
        expect(s.Kinopoisk.open).toHaveBeenCalledWith(s.owner.card)
        s.Permit.child=true
        menu.onSelect(menu.items[0])
        s.module.onWatch.call(s.owner,context)
        expect(s.dispatch).toHaveBeenCalledOnce()
        expect(s.show).toHaveBeenCalledOnce()
    })
    it('shows a late source without rebuilding priority/focus and ignores replies after destruction',()=>{
        const s=menuSetup()
        s.module.onCreate.call(s.owner)
        s.ready()
        expect(s.removeClass).toHaveBeenCalledWith('hide')
        expect(s.emit).not.toHaveBeenCalled()
        s.module.onDestroy.call(s.owner)
        s.ready()
        expect(s.removeClass).toHaveBeenCalledOnce()
    })
})

describe('child controls remain independent of global filtering',()=>{
    it('does not mutate reused plugin option descriptors and rechecks each card at selection',()=>{
        const s=setup(),dispatch=vi.fn(),shared={title:'Astro',onSelect:dispatch},menus=[]
        let enter
        const module=loadBrowserModule('src/components/full/start/options.js',{
            ...s.globals,Storage:{field:()=>false},TMDB:{parsePG:()=> '6+'},
            Lampa:{Listener:{send:(name,event)=>event.options.push(shared)}},
            Friends:{canRecommend:()=>false},Lang:{translate:x=>x},Select:{show:menu=>menus.push(menu)}
        })
        s.globals.window.lampa_settings.disable_features.ai=true
        for(const card of [{adult:true},{adult:false}]){
            module.onCreate.call({card,html:{find:()=>({on:(event,handler)=>{enter=handler}})}})
            enter()
        }
        expect(shared.onSelect).toBe(dispatch)
        expect(menus[0].items[0]).not.toBe(shared)
        s.Permit.child=true
        menus[0].items[0].onSelect()
        expect(dispatch).not.toHaveBeenCalled()
        menus[1].items[0].onSelect()
        expect(dispatch).toHaveBeenCalledOnce()
    })
    it.each([false,true])('child=%s cannot persist adult confirmation while adult profile can',child=>{
        const s=setup({child}),set=vi.fn(),refresh=vi.fn()
        const CustomConfig={contentFilteringEnabled:true}
        const ContentPolicy=loadBrowserModule('src/custom/content_policy.js',{CustomConfig})
        let warning,modal
        const node={find(){return this},on(){return this},append(){return this},remove(){return this}}
        const Description=loadBrowserModule('src/components/full/descr.js',{
            ...s.globals,ContentPolicy,Emit:class{emit(){}},Template:{get:()=>node},
            TMDB:{parseCountries:()=>[]},Utils:{numberWithSpaces:x=>String(x)},Lang:{translate:x=>x},$:()=>node,
            Storage:{field:()=>false,set},Lampa:{Activity:{refresh}},Controller:{toggle:vi.fn()},
            Warning:class{constructor(options){warning=options}render(){return node}},Modal:{open:options=>{modal=options},close:vi.fn()}
        })
        const instance=new Description({movie:{adult:true,genres:[],production_companies:[]}})
        instance.create()
        warning.onSelect();modal.buttons[0].onSelect()
        expect(set.mock.calls.length).toBe(child?0:1)
        expect(refresh.mock.calls.length).toBe(child?0:1)
    })
})
