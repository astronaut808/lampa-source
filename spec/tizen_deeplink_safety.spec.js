import {describe,expect,test,vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

function setup(payload,notices=[]){
    const window={addEventListener:vi.fn()},sections=[]
    const tizen={application:{getCurrentApplication:()=>({
        appInfo:{id:'org.lampa.service'},
        getRequestedAppControl:()=>payload?{appControl:{data:[{key:'PAYLOAD',value:[payload]}]}}:null
    })}}
    const module=loadBrowserModule('src/core/tizen.js',{
        window,tizen,console:{log:vi.fn()},
        Timer:{add:vi.fn()},
        Account:{Api:{notices:cb=>cb(notices)}},
        TMDB:{get:()=>{}},
        Status:function(){this.append=(name,section)=>sections.push(section);this.error=()=>{}},
        Favorite:{continues:()=>[]},
        Activity:{push:vi.fn()},
        Lang:{translate:s=>s}
    })
    return {module,window,sections}
}
describe('Tizen startup payload safety',()=>{
    test('malformed deeplink PAYLOAD does not break init and sets no deep link',()=>{
        const s=setup('{oops')
        expect(()=>s.module.init()).not.toThrow()
        expect(s.window.start_deep_link).toBeUndefined()
    })
    test('valid PAYLOAD still sets the deep link',()=>{
        const s=setup(JSON.stringify({values:JSON.stringify({url:'/full/movie/1',id:1})}))
        s.module.init()
        expect(s.window.start_deep_link).toMatchObject({component:'full',id:1,method:'movie',source:'tmdb'})
    })
    test('malformed notice data is skipped without throwing',()=>{
        const s=setup(null,[{viewed:false,data:'{bad'}])
        expect(()=>s.module.init()).not.toThrow()
        expect(s.sections).toEqual([{title:'title_notice',tiles:[],position:0}])
    })
    test('valid notice data still produces a tile',()=>{
        const s=setup(null,[
            {viewed:false,data:'{bad'},
            {viewed:false,data:JSON.stringify({card:{title:'X'},type:'new_episode'})}
        ])
        s.module.init()
        expect(s.sections[0].tiles).toHaveLength(1)
    })
    test('notice without card is skipped without throwing or adding a tile',()=>{
        const s=setup(null,[{viewed:false,data:'{"foo":1}'}])
        expect(()=>s.module.init()).not.toThrow()
        expect(s.sections).toEqual([{title:'title_notice',tiles:[],position:0}])
    })
})
