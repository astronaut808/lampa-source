import {afterEach, describe, expect, it, vi} from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'
import {loadBrowserModule} from './helpers/browser_module'
import Keys from '../src/core/tmdb/keys'
import Subscribe from '../src/utils/subscribe'

const fullSource = fs.readFileSync(new URL('../src/components/full.js', import.meta.url), 'utf8')
    .replace(/^import .+$/gm, '').replace('export default component', 'globalThis.createCard = component')
const utilsSource = fs.readFileSync(new URL('../src/utils/utils.js', import.meta.url), 'utf8')
const ageCheck = utilsSource.slice(utilsSource.indexOf('function canWatchChildren('), utilsSource.indexOf('\nfunction trigger('))

async function cardHarness(enabled, child = false, lgbtList = {}, options = {}){
    vi.resetModules()
    const window = {
        LampaRuntimeConfig: {contentFilteringEnabled: enabled},
        lampa_settings: {dcma: [], lgbt: lgbtList},
        innerWidth: options.width || 700
    }
    vi.stubGlobal('window', window)
    const policy = (await import('../src/custom/content_policy')).default
    const permit = {child, profile: {age: 12}}
    const storage = {field:name=>name === 'adult_content_view' && Boolean(options.confirmed)}
    const realTmdb = loadBrowserModule('src/core/api/sources/tmdb.js', {
        Reguest:class{}, ContentPolicy:policy, Permit:permit, Storage:storage,
        Arrays:{isArray:Array.isArray}
    })
    const api = {full: vi.fn(),img:path=>path}
    const listener = {send: vi.fn()}
    const html = {addClass: vi.fn(), prepend: vi.fn(), css:vi.fn(),find(selector){return {remove:vi.fn(),css:(name,value)=>this.css(selector,name,value)}}}
    const activity = {loader: vi.fn(), toggle: vi.fn(),refresh:vi.fn()}
    const comp = {
        object: {id: 123, method: 'movie'}, params: {empty: {}}, html, activity, items: [], scroll: {},
        props: {
            data: {},
            set(data){Object.assign(this.data, data)},
            get(key){return this.data[key]},
            all(){return this.data}
        },
        use(handlers){this.handlers = handlers},
        emit: vi.fn(function(name, ...args){
            const handler = this.handlers['on' + name[0].toUpperCase() + name.slice(1)]
            if(handler) handler.call(this, ...args)
        }),
        empty: vi.fn()
    }
    const context = {
        window, ContentPolicy: policy, Permit: permit, Api: api, Arrays:{isArray:Array.isArray},AccountListener:Subscribe(),
        Lampa: {Listener: listener, Account: {Permit: permit}},
        $: value=>value,
        Utils: {createInstance: ()=>comp, dcma: ()=>policy.dmcaMatch(window.lampa_settings.dcma, 'movie', 123),imgLoad:vi.fn(),cardImgBackgroundBlur:movie=>movie.backdrop_path},
        MainModule: {only: vi.fn()}, Platform: {screen: ()=>true},
        VPN: {is: ()=>true}, Storage:storage,
        TMDB: {...realTmdb,parsePG: movie=>movie.rating || '18+'},
        Keys,
        Background:{immediately:vi.fn(),node:{style:{}},render(){return [this.node]}},
        Lang: {translate: key=>key}, Template: {elem: ()=>({})}, Timetable: {update: vi.fn()}
    }
    for(const name of ['Start', 'Description', 'MetadataChart', 'MetadataTags', 'Persons', 'Discuss', 'Episodes', 'Cards', 'Main']) context[name] = class {create(){}}
    vm.runInNewContext(ageCheck + '\nglobalThis.ageCheck = canWatchChildren', context)
    context.Utils.canWatchChildren = vi.fn(context.ageCheck)
    vm.runInNewContext(fullSource, context)
    context.createCard(comp.object)
    comp.emit('create')
    expect(api.full).toHaveBeenCalledTimes(1)
    return {comp, context, success: api.full.mock.calls[0][1], failure: api.full.mock.calls[0][2]}
}

afterEach(()=>vi.unstubAllGlobals())

describe.each([false, true])('full-card callback, content filtering=%s', enabled=>{
    it.each([false,true])('handles raw adult flags, cache-safe related rows, backgrounds and plugin events: confirmed=%s',async confirmed=>{
        const {comp,context,success}=await cardHarness(enabled,false,{}, {confirmed,width:1000})
        const movie=Object.freeze({id:123,title:'Movie',adult:true,softcore:true,backdrop_path:'/backdrop.svg'})
        const results=Object.freeze([Object.freeze({id:1,adult:true}),Object.freeze({id:2,softcore:true}),Object.freeze({id:3})])
        const payload=Object.freeze({movie,recomend:Object.freeze({results})})
        success(payload)
        const restricted=enabled&&!confirmed
        expect(comp.object.card.adult).toBe(restricted)
        expect(movie.adult).toBe(true)
        expect(payload.movie).toBe(movie)
        expect(payload.recomend.results).toBe(results)
        expect(comp.props.get('recomend').results.map(x=>x.id)).toEqual(restricted?[3]:[1,2,3])
        expect(context.Utils.imgLoad.mock.calls.length).toBe(restricted?0:1)
        expect(context.Lampa.Listener.send).toHaveBeenCalledWith('full',expect.objectContaining({type:'start'}))
        expect(context.Lampa.Listener.send).toHaveBeenCalledWith('full',expect.objectContaining({type:'complite'}))
        expect(comp.activity.loader).toHaveBeenCalledWith(false)
        comp.emit('start')
        expect(context.Background.node.style.visibility).toBe(restricted?'hidden':'')
        expect(comp.html.css).toHaveBeenCalledWith('.full-start__background, .full--poster','visibility',restricted?'hidden':'')
        comp.emit('pause')
        expect(context.Background.node.style.visibility).toBe('')
    })

    it('does not let a saved adult confirmation bypass child protections',async()=>{
        const {comp,context,success}=await cardHarness(enabled,true,{}, {confirmed:true})
        success({movie:{id:123,title:'Movie',rating:'6+',adult:true,softcore:true},recomend:{results:[{id:2,adult:true},{id:3}]}})
        expect(comp.object.card.adult).toBe(true)
        expect(comp.props.get('recomend').results.map(x=>x.id)).toEqual([3])
        expect(context.Lampa.Listener.send.mock.calls.some(([name,event])=>name==='full'&&event.type==='start')).toBe(false)
        comp.emit('createAndAppend','start')
        expect(context.Lampa.Listener.send.mock.calls.some(([name,event])=>name==='full'&&event.type==='build')).toBe(false)
    })
    it('retains raw adult metadata after opt-out for a later child profile',async()=>{
        const {comp,context,success}=await cardHarness(enabled,false,{}, {confirmed:true})
        success({movie:{id:123,title:'Movie',rating:'6+',adult:true,backdrop_path:'/adult.svg'}})
        expect(comp.object.card.adult).toBe(false)
        context.Permit.child=true
        comp.emit('start')
        expect(context.Background.node.style.visibility).toBe('hidden')
        expect(comp.html.css).toHaveBeenCalledWith('.full-start__background, .full--poster','visibility','hidden')
        comp.emit('destroy')
        expect(context.Background.node.style.visibility).toBe('')
    })
    it('does not release another card background during delayed Back destruction',async()=>{
        const {comp,context,success}=await cardHarness(enabled,true)
        success({movie:{id:123,adult:true}})
        comp.emit('start')
        const previous={...comp,card_destroyed:false,props:{get:()=>({id:456,softcore:true})}}
        previous.emit('start')
        comp.emit('destroy')
        expect(context.Background.node.style.visibility).toBe('hidden')
        previous.emit('pause')
        expect(context.Background.node.style.visibility).toBe('')
    })
    it('refreshes an open card on a late child profile check and releases both subscriptions',async()=>{
        const {comp,context,success}=await cardHarness(enabled,false,{}, {confirmed:true})
        success({movie:{id:123,adult:true,rating:'6+'}})
        comp.emit('start')
        context.Permit.child=true
        context.AccountListener.send('profile_check')
        expect(context.Background.node.style.visibility).toBe('hidden')
        expect(comp.html.css).toHaveBeenCalledWith('.buttons--container, .button--priority, .button--play','visibility','hidden')
        expect(comp.activity.refresh).toHaveBeenCalledOnce()
        context.AccountListener.send('profile_check')
        expect(comp.activity.refresh).toHaveBeenCalledOnce()
        comp.emit('destroy')
        expect(context.AccountListener.has('profile_check',comp.card_profile_update)).toBe(false)
        expect(context.AccountListener.has('profile_select',comp.card_profile_update)).toBe(false)
    })
    it.each([
        ['server DMCA flag', {blocked: true}, {}, undefined],
        ['server LGBT flag', {lgbt: 'server'}, {}, 'server'],
        ['cached LGBT list', {}, {'123_movie': true}, 'list'],
        ['LGBT keyword', {keywords: {keywords: [{name: 'LGBT'}]}}, {}, 'keyword (lgbt)']
    ])('handles %s in the actual card load callback', async (_, flags, list, reason)=>{
        const {comp, success} = await cardHarness(enabled, false, list)
        success({movie: {id: 123, title: 'Movie', ...flags}})

        if(enabled){
            expect(comp.empty).toHaveBeenCalledWith(expect.objectContaining({blocked: true}))
            expect(comp.empty.mock.calls[0][0].lgbt).toBe(reason)
            expect(comp.card_ready).toBe(false)
            expect(comp.activity.toggle).not.toHaveBeenCalled()
        }
        else{
            expect(comp.empty).not.toHaveBeenCalled()
            expect(comp.card_ready).toBe(true)
            expect(comp.activity.loader).toHaveBeenCalledWith(false)
            expect(comp.activity.toggle).toHaveBeenCalledTimes(1)
            expect(comp.object.card.id).toBe(123)
        }
    })

    it('retains the missing-card and upstream HTTP error paths', async ()=>{
        const {comp, success, failure} = await cardHarness(enabled)
        success({})
        expect(comp.empty).toHaveBeenCalledWith({empty: true})
        failure({status: 404})
        expect(comp.empty).toHaveBeenLastCalledWith({status: 404})
        expect(comp.activity.toggle).not.toHaveBeenCalled()
        expect(comp.card_ready).toBe(false)
    })

    it('only suppresses related rows for adult keywords when filtering is enabled', async ()=>{
        const {comp, context, success} = await cardHarness(enabled)
        success({
            movie: {id: 456, title: 'Movie', keywords: {keywords: [{name: 'sex'}]}},
            recomend: {results: [{id: 789}]}
        })
        expect(comp.rows.some(row=>Array.isArray(row) && row[0] === 'cards')).toBe(!enabled)
        expect(Boolean(comp.object.card.adult)).toBe(enabled)
        expect(context.Lampa.Listener.send).toHaveBeenCalledWith('full', expect.objectContaining({type: 'complite'}))
        expect(comp.card_ready).toBe(true)
    })

    it('still applies the real child age check and sensitive keyword restrictions', async ()=>{
        const {comp, context, success} = await cardHarness(enabled, true)
        success({
            movie: {id: 456, title: 'Movie', rating: '18+', keywords: {keywords: [{name: 'sex'}]}},
            recomend: {results: [{id: 789}]}
        })
        expect(context.Utils.canWatchChildren).toHaveBeenCalledWith('18+', 12)
        expect(context.Utils.canWatchChildren.mock.results[0].value).toBe(false)
        expect(context.Lampa.Listener.send.mock.calls.filter(([name])=>name === 'full')).toHaveLength(0)
        expect(comp.object.card.adult).toBe(true)
        expect(comp.rows.some(row=>Array.isArray(row) && row[0] === 'cards')).toBe(false)
    })
})
