import {expect, test, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module.js'
import Subscribe from '../src/utils/subscribe'

const settle = ()=>new Promise(resolve=>setImmediate(resolve))

function databaseModule(bookmarks){
    let params = []
    let modal
    let notices = []
    let settings = Subscribe(), modalListener = Subscribe(), screen = 'settings_component'
    let module = loadBrowserModule('src/interaction/database.js', {
        Settings: {addComponent: ()=>{}, addParam: (param)=>params.push(param)},
        Lang: {translate: (key)=>key},
        Lampa: {Lang: {translate: (key)=>key}, Settings: {listener: settings}},
        Storage: {getsize: ()=>{}},
        Utils: {parseTime: ()=>({full: 'date'}), bytesToSize: ()=>''},
        StorageManager: {open: ()=>{}}, Controller: {toggle: ()=>{}, enabled: ()=>({name: screen})}, Select: {}, Cache: {}, Favorite: {},
        Noty: {show: (text)=>notices.push(text)},
        Modal: {listener: modalListener, open: (value)=>{ modal = value }, close: ()=>modalListener.send('close', {active: modal})}, Bell: {push: vi.fn()},
        Permit: {sync: true}, Bookmarks: bookmarks,
        $: ()=>({text: ()=>({})})
    })
    module.init()

    return {restore: params.find(param=>param.field && param.field.name == 'fav_restore_title').onChange, getModal: ()=>modal, notices, settings, modalListener, setScreen:name=>{screen=name}}
}

test('повторное нажатие при открытом подтверждении не создаёт второй POST', async ()=>{
    let trash = Promise.resolve({history: 1, expires: 1})
    let restore = vi.fn(()=>Promise.resolve())
    let active = vi.fn(()=>true)
    let page = databaseModule({context: ()=>({}), active, trash: vi.fn(()=>trash), restore})

    page.restore()
    await settle()
    page.restore()
    page.getModal().buttons[1].onSelect()
    page.getModal().buttons[1].onSelect()
    await settle()

    expect(restore).toHaveBeenCalledTimes(1)
})

test('закрытое подтверждение и смена профиля не отправляют POST и не показывают успех', async ()=>{
    let active = true
    let restore = vi.fn(()=>Promise.resolve())
    let page = databaseModule({context: ()=>({}), active: ()=>active, trash: vi.fn(()=>Promise.resolve({history: 1, expires: 1})), restore})

    page.restore()
    await settle()
    page.getModal().onBack()
    page.getModal().buttons[1].onSelect()
    expect(restore).not.toHaveBeenCalled()

    page.restore()
    await settle()
    active = false
    page.getModal().buttons[1].onSelect()
    expect(restore).not.toHaveBeenCalled()
})

test('таймаут POST показывает ошибку без повторной отправки', async ()=>{
    let restore = vi.fn(()=>Promise.reject(new Error('timeout')))
    let page = databaseModule({context: ()=>({}), active: ()=>true, trash: vi.fn(()=>Promise.resolve({history: 1, expires: 1})), restore})

    page.restore()
    await settle()
    page.getModal().buttons[1].onSelect()
    await settle()

    expect(restore).toHaveBeenCalledTimes(1)
    expect(page.notices).toEqual(['fav_restore_error'])
})

test('settings close or navigation prevents late confirmation', async ()=>{
    for(const leave of [page=>page.settings.send('close'),page=>page.settings.send('open',{name:'interface'}),page=>page.setScreen('head')]){
        let trash = vi.fn(()=>Promise.resolve({history:1,expires:1}))
        let page = databaseModule({context:()=>({}), active:()=>true, trash})
        page.restore()
        leave(page)
        await settle()
        expect(page.getModal()).toBeUndefined()
    }
})

test('server success with local failure has a separate notice', async ()=>{
    let page = databaseModule({context:()=>({}),active:()=>true,trash:()=>Promise.resolve({history:1,expires:1}),restore:()=>Promise.reject({sync:true})})
    page.restore()
    await settle()
    page.getModal().buttons[1].onSelect()
    await settle()
    expect(page.notices).toEqual(['fav_restore_sync_error'])
})
