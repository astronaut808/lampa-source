import {describe,expect,it,vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Arrays from '../src/utils/arrays'
import Keys from '../src/core/tmdb/keys'

function setup(filtering=false,child=false,confirmed=false){
    const CustomConfig=loadBrowserModule('src/custom/config.js',{window:{LampaRuntimeConfig:{contentFilteringEnabled:filtering}}})
    const ContentPolicy=loadBrowserModule('src/custom/content_policy.js',{CustomConfig})
    const Permit={child},requests=[]
    const Storage={field:key=>key==='adult_content_view'?confirmed:'en'}
    const api=loadBrowserModule('src/core/api/sources/tmdb.js',{
        ContentPolicy,CustomConfig,Permit,Storage,Arrays,
        Reguest:class{silent(url,done,error){requests.push({url,done,error})}timeout(){}},
        Status:loadBrowserModule('src/utils/status.js',{}),Date,
        TMDB:{api:path=>'https://fixture.invalid/3/'+path,key:()=> 'fixture'},
        Utils:{addSource:data=>data},Lang:{translate:x=>x},VPN:{is:()=>false}
    })
    return {ContentPolicy,Permit,Storage,api,requests,restricted:child||(filtering&&!confirmed)}
}

describe.each([false,true])('upstream adult filter with global policy=%s',filtering=>{
    describe.each([false,true])('child=%s',child=>{
        it.each([false,true])('keeps adult/softcore list and filmography decisions coherent, confirmed=%s',confirmed=>{
            const s=setup(filtering,child,confirmed)
            expect(s.ContentPolicy.adultContentRestricted(child,confirmed)).toBe(s.restricted)
            const list=Object.freeze([Object.freeze({id:1}),Object.freeze({id:2,adult:true}),Object.freeze({id:3,softcore:true})])
            const result=s.api.filterAdult(list)
            expect(result.map(x=>x.id)).toEqual(s.restricted?[1]:[1,2,3])
            if(!s.restricted)expect(result).toBe(list)
            expect(list.map(x=>x.id)).toEqual([1,2,3])
            expect(s.api.filterAdult(undefined)).toBeUndefined()
            expect(s.api.filterAdult(null)).toBeNull()
            const done=vi.fn()
            s.api.person({id:7,only_credits:'movie'},done,vi.fn())
            const request=s.requests.find(x=>x.url.includes('combined_credits'))
            expect(request).toBeTruthy()
            request.done({cast:[{id:1,media_type:'movie'},{id:2,media_type:'movie',adult:true},{id:3,media_type:'movie',softcore:true}],crew:[]})
            expect(done).toHaveBeenCalledOnce()
            expect(done.mock.calls[0][0].credits.movie.map(x=>x.id)).toEqual(s.restricted?[1]:[1,2,3])
        })
    })
})

describe('upstream keyword matching without accidental censorship',()=>{
    it.each(['sex scene','teen sex','pornography','porno','fetishism','incestuous','softcore','pink film'])('recognizes intended adult keyword: %s',word=>{
        expect(Keys.adultKeyword(word)).toBe(true)
    })
    it.each(['sexual abuse','homosexuality','Sussex','Essex','drama','Sexübergriff','ésex','порноsex',undefined,null,''])('does not classify an unrelated or invalid keyword: %s',word=>{
        expect(Keys.adultKeyword(word)).toBe(false)
    })
    it.each([false,true])('uses the new matcher only when filtering/child policy requires it: %s',filtering=>{
        const s=setup(filtering)
        const tags=[{name:'sexual abuse'},{name:'sex scene'},{name:'pornography'},{name:'drama'}]
        expect(s.ContentPolicy.visibleKeywords(tags,Keys.adult,Keys.lgbt,false,Keys.adultKeyword)).toEqual(filtering?[tags[0],tags[3]]:tags)
        expect(s.ContentPolicy.visibleKeywords(tags,Keys.adult,Keys.lgbt,true,Keys.adultKeyword)).toEqual([tags[0],tags[3]])
    })
})

describe('poster policy is enforced even outside the full-card component',()=>{
    it.each([
        [false,false,false,false], [true,false,false,true], [true,false,true,false],
        [false,true,false,true], [false,true,true,true], [true,true,true,true]
    ])('raw softcore poster: policy=%s child=%s confirmed=%s masked=%s',(filtering,child,confirmed,masked)=>{
        const s=setup(filtering,child,confirmed),after=vi.fn()
        const im={0:{style:{}},after,parent:()=>({addClass:vi.fn()})}
        const elem=vi.fn(()=>({style:{}}))
        const Poster=loadBrowserModule('src/components/full/start/poster.js',{
            ContentPolicy:s.ContentPolicy,Permit:s.Permit,Storage:s.Storage,
            Template:{elem},Color:{circlePattern:()=> 'fixture-pattern'},window:{innerWidth:1000}
        })
        Poster.onCreate.call({html:{find:()=>im},card:{softcore:true,img:'/poster.svg'}})
        expect(elem.mock.calls.length).toBe(masked?1:0)
        expect(after.mock.calls.length).toBe(masked?1:0)
    })
})
