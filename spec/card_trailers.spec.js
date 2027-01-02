import {describe, expect, it, vi} from 'vitest'
import Status from '../src/utils/status'
import {loadBrowserModule} from './helpers/browser_module'

function harness({policy, profile, lang='ru'}){
    const window = {
        LampaRuntimeConfig: policy === 'runtime' ? {trailersEnabled:false} : policy === 'default' ? {trailersEnabled:true} : {},
        lampa_settings: {account_use:true, disable_features:{trailers:policy === 'upstream'}}
    }
    const pending = [], requests = []
    const FixtureRequest = class {
        timeout(){}
        silent(url, success, failure){
            const path = new URL(url).pathname
            requests.push(path)
            pending.push({url, path, success, failure})
        }
    }
    const api = {sources:{}}
    const fixtureTmdb = {key:()=> 'fixture',api:url=> 'https://tmdb.invalid/3/'+url}
    const globals = {
        window, Status, Reguest:FixtureRequest, Api:api, Manifest:{cub_domain:'cub.invalid'}, TMDBApi:fixtureTmdb,
        Lang:{selected:()=>lang === 'ru'},
        Storage:{field:key=>key === 'tmdb_lang' || key === 'language' ? lang : false,get:()=>({})},
        Permit:{child:profile !== 'adult',child_small:profile === 'young'},
        Arrays:{isArray:Array.isArray}, Keys:{filter:[]},
        Utils:{dcma:()=>false,addSource:value=>value,countSeasons:()=>2,protocol:()=> 'https://',
            addUrlComponent:(url,part)=>url+(url.includes('?')?'&':'?')+part},
        CustomConfig:loadBrowserModule('src/custom/config.js',{window})
    }
    api.sources.tmdb = loadBrowserModule('src/core/api/sources/tmdb.js',{...globals,TMDB:fixtureTmdb})
    api.sources.cub = loadBrowserModule('src/core/api/sources/cub.js',{...globals,TMDB:api.sources.tmdb})
    const flush = ({detailsLast=false,failDetails=false}={})=>{
        // The trailer and enrichment lanes may complete before the main details response.
        if(detailsLast) pending.push(pending.shift())
        while(pending.length){
            const request=pending.shift()
            if(request.url.includes('append_to_response')){
                if(failDetails) request.failure()
                else request.success({id:42,overview:'Fixture'})
            }
            else if(request.path.endsWith('/videos')){
                request.success({results:[{name:new URL(request.url).searchParams.get('language')}]})
            }
            else request.success({results:[]})
        }
    }
    return {api,requests,flush}
}

describe.each(['tmdb','cub'])('%s full card trailers',source=>{
    describe.each([false,true])('progressive=%s',progressive=>{
        it.each([
            ['default','adult',2], ['runtime','adult',0], ['upstream','adult',0],
            ['default','child',0], ['runtime','child',0], ['runtime','young',0]
        ])('policy=%s profile=%s makes %s video requests', (policy,profile,count)=>{
            const {api,requests,flush}=harness({policy,profile})
            const done=vi.fn(), fail=vi.fn()
            api.sources[source].full({id:42,method:profile==='young'?'tv':'movie'},done,fail,progressive?vi.fn():undefined)
            flush({detailsLast:!progressive})
            expect(requests.filter(path=>path.endsWith('/videos'))).toHaveLength(count)
            expect(done).toHaveBeenCalledOnce()
            expect(done.mock.calls[0][0].movie.id).toBe(42)
            expect(fail).not.toHaveBeenCalled()
            if(count) expect(done.mock.calls[0][0].videos.results.map(item=>item.name)).toEqual(['ru','en'])
            else expect(done.mock.calls[0][0].videos).toBeUndefined()
        })
    })

    it('does not turn a failed details request into a successful card',()=>{
        const {api,flush}=harness({policy:'runtime',profile:'adult'})
        const done=vi.fn(), fail=vi.fn()
        api.sources[source].full({id:42,method:'movie'},done,fail,vi.fn())
        flush({detailsLast:true,failDetails:true})
        expect(fail).toHaveBeenCalledOnce()
        expect(done).not.toHaveBeenCalled()
    })
})

it('keeps the public TMDB.videos API callable by an extension',()=>{
    const {api,requests,flush}=harness({policy:'runtime',profile:'adult',lang:'en'})
    const done=vi.fn()
    api.sources.tmdb.videos({id:42,method:'movie'},done,vi.fn())
    flush()
    expect(requests).toEqual(['/3/movie/42/videos'])
    expect(done).toHaveBeenCalledWith({results:[{name:'en'}]})
})
