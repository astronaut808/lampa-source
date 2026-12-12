import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'
import Arrays from '../src/utils/arrays'
import Progress from '../src/utils/progress'
import Order from '../src/core/content_rows_order'

function harness(){
    const stored={}, Permit={access:false,profile:{}}
    const rows=loadBrowserModule('src/core/content_rows.js',{
        Arrays,Progress,Order,Permit,Storage:{get:(key,value)=>key in stored ? stored[key] : JSON.parse(value),set:(key,value)=>{stored[key]=value}}
    })
    const api=loadBrowserModule('src/core/api/api.js',{TMDB:{},CUB:{},Arrays,Progress,Reguest:class{}})
    const data=name=>({title:name,results:[{id:1}]})
    return {rows,api,data,stored,Permit}
}

describe('late rows and the actual batch loader',()=>{
    it('can reopen a screen using a frozen, reused plugin loader and result',()=>{
        let {rows,api,data}=harness()
        let original=Object.freeze(data('plugin'))
        let loader=Object.freeze(done=>done(original))
        rows.add({name:'plugin',title:'Plugin',screen:['main'],call:()=>loader})
        for(let i=0;i<2;i++){
            let params={},calls=[],done=vi.fn(),empty=vi.fn()
            rows.call('main',params,calls)
            api.partNext(calls,3,done,empty)
            expect(done).toHaveBeenCalledWith([{...original,row_name:'plugin'}])
            expect(empty).not.toHaveBeenCalled()
            rows.detach(params)
        }
        expect(original).not.toHaveProperty('row_name')
        expect(loader).not.toHaveProperty('part_taken')
    })
    it.each([true,false])('places late rows in order even when they answer in reverse, already attached=%s',attached=>{
        let {rows,api,data}=harness()
        let params={},calls=['A','B','C'].map(name=>rows.named(name,name,done=>done(data(name))))
        let rendered=[],callbacks={}
        rows.call('main',params,calls)
        api.partNext(calls,3,parts=>{rendered=parts.map(part=>part.row_name)},()=>{})
        let view=(parts,after)=>{
            let at=rendered.findIndex(name=>after.includes(name))
            rendered.splice(at<0?rendered.length:at,0,...parts.map(part=>part.row_name))
        }
        if(attached) rows.attach(params,view)
        for(let [name,index] of [['X',1],['Y',2]]) rows.add({name,title:name,screen:'main',index,call:()=>done=>{callbacks[name]=done}})
        callbacks.Y(data('Y')); callbacks.X(data('X'))
        if(!attached) rows.attach(params,view)
        expect(rendered).toEqual(['A','X','Y','B','C'])
    })
    it('preserves the batch cap, refills empty results and does not execute a hidden row',()=>{
        let {rows,api,data,stored}=harness()
        stored.content_rows_main_order={default:{hidden:['B']}}
        let params={}, callbacks={}, done=vi.fn()
        let calls=['A','B','C','D','E','F','G'].map(name=>rows.named(name,name,finish=>{callbacks[name]=finish}))
        rows.call('main',params,calls)
        api.partNext(calls,3,done,vi.fn())
        expect(Object.keys(callbacks)).toEqual(['A','C','D'])
        callbacks.A(data('A')); callbacks.C(); callbacks.D()
        expect(Object.keys(callbacks)).toEqual(['A','C','D','E','F','G'])
        callbacks.E(data('E')); callbacks.F(data('F')); callbacks.G()
        expect(done.mock.calls[0][0].map(item=>item.row_name)).toEqual(['A','E','F'])
        expect(done).toHaveBeenCalledOnce()
    })
    it('drops a late reply if the profile changed before the row loaded',()=>{
        let {rows,api,data,Permit}=harness()
        let params={},calls=[rows.named('A','A',done=>done(data('A')))],view=vi.fn(), finish
        rows.call('main',params,calls)
        api.partNext(calls,3,vi.fn(),vi.fn())
        rows.attach(params,view)
        rows.add({name:'X',title:'X',screen:'main',index:0,call:()=>done=>{finish=done}})
        Permit.access=true; Permit.profile={id:7}
        finish(data('X'))
        expect(view).not.toHaveBeenCalled()
    })
    it('does not insert a fast late row before its in-flight pagination anchors',()=>{
        let {rows,api,data}=harness()
        let params={}, callbacks={}, rendered=[]
        let calls=['A','B','C','D','E','F'].map(name=>rows.named(name,name,done=>{callbacks[name]=done}))
        rows.call('main',params,calls)
        const append=parts=>rendered.push(...parts.map(part=>part.row_name))
        api.partNext(calls,3,append,vi.fn())
        for(let name of ['A','B','C']) callbacks[name](data(name))
        rows.attach(params,(parts,after)=>{
            let at=rendered.findIndex(name=>after.includes(name))
            rendered.splice(at<0?rendered.length:at,0,...parts.map(part=>part.row_name))
        })
        let next=vi.fn((resolve,reject)=>api.partNext(calls,3,resolve,reject))
        const flags={}
        let component=loadBrowserModule('src/components/main.js',{
            Utils:{createInstance:()=>({use:handlers=>Object.assign(flags,handlers),build(){}})},Main:{},
            Api:{main:()=>next},StartupMetrics:{},ContentRows:rows
        })(params)
        flags.onCreate.call(component)
        flags.onNext.call(component,append,vi.fn())
        rows.add({name:'X',title:'X',screen:'main',index:4,call:()=>done=>done(data('X'))})
        expect(rendered).toEqual(['A','B','C'])
        for(let name of ['D','E','F']) callbacks[name](data(name))
        expect(rendered).toEqual(['A','B','C','D','X','E','F'])
    })
})

it('inserts against pending rows without disturbing the current focus',()=>{
    const items=loadBrowserModule('src/interaction/items/main/module/items.js',{})
    const row=name=>({row_name:name})
    const state={items:[{data:row('A')}],loaded:[[row('B')],[row('C')]],limit_view:1,active:0}
    items.onInsertLines.call(state,[row('X')],['C'])
    expect(state.loaded.flat().map(part=>part.row_name)).toEqual(['B','X','C'])
    expect(state.active).toBe(0)
})
