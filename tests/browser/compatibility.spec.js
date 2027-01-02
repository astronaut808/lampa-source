const {test, expect} = require('@playwright/test')

const movie = {id: 101, title: 'Smoke movie', original_title: 'Smoke movie', overview: 'A deterministic test card.',
    media_type: 'movie', release_date: '2020-01-01', vote_average: 7, vote_count: 100,
    poster_path: '/poster.svg', backdrop_path: null, genre_ids: [18], adult: false}
const profileName = '<fixture-name>Viewer</fixture-name>'
const achievementsTraffic = /\/api\/(?:achievements\/|history\/finish(?:[/?]|$)|friends\/achievements(?:[/?]|$))/
const forbidden = /\/api\/metric\/|\/api\/kinopoisk\/list|\/api\/extensions\/install|\/api\/ad\/|personal\.lampa|google-analytics\.com|googletagmanager\.com|\/plugin\/(shots|engineer|halloween|black-friday|snow|new-year|womens-day)(?:[/?]|$)/

async function boot(page, {vidaa = false, telemetry = false, achievements = false, presence = false, socket = false, detailsStatus = 200, optionalDelay = 0, detailsDelay = 0, contentFiltering, trailersEnabled, includeTrailer = false, adultFlags = {}} = {}){
    const requests = [], errors = [], frames = []
    let socketRoute
    page.on('request', request=>requests.push(request.url()))
    page.on('pageerror', error=>errors.push(error.message))
    if(socket) await page.routeWebSocket('**/socket.fixture.invalid/**', route=>{
        socketRoute = route
        route.onMessage(raw=>{if(raw !== 'ping') frames.push(JSON.parse(String(raw)))})
    })
    await page.addInitScript(({socket})=>{
        localStorage.setItem('language','en')
        localStorage.setItem('tmdb_lang','en')
        localStorage.setItem('source','tmdb')
        window.lampa_settings = {socket_use:socket, socket_url:'wss://socket.fixture.invalid/', geo:false, mirrors:false, demo:false, white_use:false}
    }, {socket})
    await page.route('**/*', async route=>{
        const url = new URL(route.request().url())
        const local = url.origin === new URL(test.info().project.use.baseURL || process.env.LAMPA_TEST_URL || 'http://127.0.0.1:18090').origin
        const json = (data, status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)})
        if(local && url.pathname === '/runtime-config.js' && vidaa){
            return route.fulfill({contentType:'application/javascript',body:'window.LampaRuntimeConfig={vidaa4kEnabled:true,vidaaBufferEnabled:true}'})
        }
        if(local && url.pathname === '/runtime-config.js' && (telemetry || achievements || presence || typeof contentFiltering === 'boolean' || typeof trailersEnabled === 'boolean')){
            return route.fulfill({contentType:'application/javascript',body:'window.LampaRuntimeConfig=' + JSON.stringify({cubTelemetryEnabled:telemetry,cubAchievementsEnabled:achievements,cubPresenceEnabled:presence,builtinAdsEnabled:false,kinopoiskEnabled:false,contentFilteringEnabled:contentFiltering,trailersEnabled,shotsEnabled:false,seasonalEventsEnabled:false,postPlaybackReactionsEnabled:false})})
        }
        if(local && url.pathname === '/plugins_black_list.json') return json([])
        if(local && url.pathname === '/plugins/modification.js') return route.fulfill({contentType:'application/javascript',body:''})
        if(local) return route.continue()
        if(url.pathname.startsWith('/3/')){
            if(/\/credits$/.test(url.pathname)) return json({cast:[],crew:[]})
            if(/\/movie\/(101|404)$/.test(url.pathname)){
                if(detailsDelay) await new Promise(resolve=>setTimeout(resolve,detailsDelay))
                if(page.isClosed()) return
                return json({...movie,id:Number(url.pathname.split('/').pop()),runtime:100,genres:[],production_countries:[],production_companies:[],spoken_languages:[],belongs_to_collection:null,
                    keywords:{keywords:[]},external_ids:{},images:{backdrops:[],posters:[]},...adultFlags}, detailsStatus)
            }
            if(url.pathname.endsWith('/videos')) return json({results:includeTrailer ? [{name:'Fixture trailer',site:'YouTube',key:'test-id',type:'Trailer'}] : []})
            if(/\/recommendations$|\/similar$/.test(url.pathname)) return json({results:[]})
            return json({results:[movie],page:1,total_pages:1,total_results:1})
        }
        if(url.pathname.includes('/api/plugins/blacklist')) return json([])
        if(url.pathname.includes('/api/reactions/') || url.pathname.includes('/metadata')){
            if(optionalDelay) await new Promise(resolve=>setTimeout(resolve, optionalDelay))
            if(page.isClosed()) return
            return json({result:[],status:'pending'})
        }
        if(url.pathname.includes('/api/history/list')) return json({history:[{card:movie,views:1}],page:1,total_pages:1,total:1})
        if(url.pathname.includes('/api/profiles/all')) return json({secuses:true,profiles:[{id:7,name:profileName,icon:1}]})
        if(achievementsTraffic.test(url.pathname)) return json({secuses:true,achievements:[]})
        if(url.pathname.includes('/api/metric/')) return json({})
        if(url.pathname.endsWith('.svg') || /image\.tmdb|b-cdn/.test(url.hostname)){
            return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#284a68"/></svg>'})
        }
        if(route.request().resourceType() === 'script') return route.fulfill({contentType:'application/javascript',body:''})
        return json({results:[],result:[]})
    })
    await page.goto('/?component=main&source=tmdb&page=1')
    await expect(page.locator('.welcome')).toHaveCount(0)
    await expect(page.locator('.card__title').filter({hasText:'Smoke movie'}).first()).toBeVisible()
    return {requests,errors,frames,sendFrame:msg=>{
        if(!socketRoute) throw new Error('websocket route not captured')
        socketRoute.send(JSON.stringify(msg))
    }}
}

for(const presence of [false,true]){
    test('WebSocket presence is '+(presence ? 'explicitly enabled' : 'blocked without breaking synchronization'),async({page})=>{
        const s=await boot(page,{socket:true,presence})
        await expect.poll(()=>s.frames.some(frame=>frame.method==='start')).toBe(true)
        await page.evaluate(()=>{
            Lampa.Socket.send('watching',{params:{id:101,method:'movie'}})
            Lampa.Socket.send('check_token',{})
            Lampa.Socket.send('timeline',{time:42})
        })
        await expect.poll(()=>s.frames.some(frame=>frame.method==='timeline' && frame.time===42)).toBe(true)
        expect(s.frames.some(frame=>frame.method==='check_token')).toBe(true)
        expect(s.frames.some(frame=>frame.method==='watching')).toBe(presence)
        expect(s.requests.filter(url=>forbidden.test(url))).toEqual([])
        expect(s.errors).toEqual([])
    })
}

for(const filtering of [false,true]){
    test('adult/softcore posters and backgrounds respect filtering='+filtering,async({page})=>{
        const s=await boot(page,{contentFiltering:filtering,adultFlags:{adult:true,softcore:true,backdrop_path:'/backdrop.svg'}})
        await page.locator('.card').first().click()
        await expect(page.locator('.full-start-new__title')).toHaveText('Smoke movie')
        await expect(page.locator('.full-start-new__poster .card__filter')).toHaveCount(filtering?1:0)
        await expect.poll(()=>page.locator('.background').evaluate(node=>node.style.visibility)).toBe(filtering?'hidden':'')
        await page.evaluate(()=>Lampa.Activity.back())
        await expect(page.locator('.full-start-new__title')).toHaveCount(0)
        await expect.poll(()=>page.locator('.background').evaluate(node=>node.style.visibility)).toBe('')
        expect(s.requests.filter(url=>forbidden.test(url))).toEqual([])
        expect(s.errors).toEqual([])
    })
}

test('late extension rows use the live catalog order and hidden loaders do not run', async({page})=>{
    const s=await boot(page)
    await page.evaluate(()=>{
        const main = Lampa.Activity.active().activity.component
        main.items[0].toggle()
        window.lateFocused = main.items[0]
        Lampa.Storage.set('content_rows_main_order',{default:{order:['fixture_top','tmdb_now_watch'],hidden:['fixture_hidden']}})
        window.lateHiddenCalls=0
        let line = title=>({title,results:[{id:101,title:'Late fixture movie',source:'tmdb',media_type:'movie'}]})
        Lampa.ContentRows.add({name:'fixture_hidden',title:'Hidden row',screen:'main',index:0,call:()=>done=>{
            window.lateHiddenCalls++
            done(line('Hidden fixture'))
        }})
        Lampa.ContentRows.add({name:'fixture_top',title:'Late row',screen:'main',index:0,call:()=>done=>done(Object.freeze(line('Late fixture')))})
    })
    await expect(page.locator('.card__title').filter({hasText:'Late fixture movie'})).toHaveCount(1)
    await expect(page.locator('.card__title').first()).toHaveText('Late fixture movie')
    expect(await page.evaluate(()=>window.lateHiddenCalls)).toBe(0)
    expect(await page.evaluate(()=>{
        let main=Lampa.Activity.active().activity.component
        return main.items[main.active] === window.lateFocused && Lampa.Controller.own(window.lateFocused)
    })).toBe(true)
    expect(s.errors).toEqual([])
    expect(s.requests.filter(url=>forbidden.test(url))).toEqual([])
})

test('catalog, card and Back work while optional enrichment is delayed', async({page})=>{
    const s = await boot(page,{optionalDelay:2000})
    await page.locator('.card').first().click()
    await expect(page.locator('.full-start-new__title')).toHaveText('Smoke movie')
    await page.evaluate(()=>Lampa.Activity.back())
    await expect(page.locator('.card__title').filter({hasText:'Smoke movie'}).first()).toBeVisible()
    await expect(page.locator('.full-start-new__title')).toHaveCount(0)
    await page.waitForTimeout(2100)
    expect(s.errors).toEqual([])
    expect(s.requests.filter(url=>forbidden.test(url))).toEqual([])
    expect(s.requests.filter(url=>/vender\/jassub\//.test(url))).toEqual([])
})

test('a 404 details response ends loading instead of leaving a spinner', async({page})=>{
    const s = await boot(page,{detailsStatus:404})
    await page.evaluate(()=>Lampa.Activity.push({component:'full',id:404,method:'movie',source:'tmdb'}))
    await expect(page.locator('.empty').last()).toBeVisible()
    await expect(page.locator('.activity__loader:visible')).toHaveCount(0)
    expect(s.errors).toEqual([])
})

for(const disabled of [false,true]){
    test('card opens with trailers '+(disabled?'disabled':'enabled by default'),async({page})=>{
        const s=await boot(page,{trailersEnabled:disabled ? false : undefined,includeTrailer:true})
        await page.locator('.card').first().click()
        await expect(page.locator('.full-start-new__title')).toHaveText('Smoke movie')
        await expect(page.locator('.activity__loader:visible')).toHaveCount(0)
        const videos=s.requests.filter(url=>/\/3\/movie\/101\/videos(?:\?|$)/.test(url))
        expect(videos).toHaveLength(disabled?0:1)
        await expect(page.locator('.full-start-new .view--trailer')).toHaveCount(disabled?0:1)
        await page.evaluate(()=>Lampa.Activity.back())
        await expect(page.locator('.card__title').filter({hasText:'Smoke movie'}).first()).toBeVisible()
        expect(s.errors).toEqual([])
    })
}

test('closing and reopening Aerial during fade does not hide the new view',async({page})=>{
    const s=await boot(page)
    const stopped=await page.evaluate(()=>{
        // Exercise real DOM and jQuery transitions without depending on a decoder or CDN.
        HTMLMediaElement.prototype.play=()=>Promise.resolve()
        HTMLMediaElement.prototype.pause=function(){this.dataset.stopped='yes'}
        HTMLMediaElement.prototype.load=()=>{}
        Lampa.Storage.set('screensaver_aerial_items',[{name:'Fixture',type:'fixture',src:{H2641080p:'http://media.fixture.invalid/movie.mp4'}}],true)
        const saver=Lampa.Screensaver
        saver.show('aerial')
        const first=document.querySelector('.screensaver__video')
        saver.stopSlideshow()
        const fading=first.isConnected
        saver.show('aerial')
        return {source:first.getAttribute('src'), paused:first.dataset.stopped, fading}
    })
    expect(stopped).toEqual({source:null,paused:'yes',fading:true})
    await expect.poll(()=>page.evaluate(()=>!window.$('.screensaver-layer').is(':animated'))).toBe(true)
    await expect(page.locator('.screensaver-layer')).toBeVisible()
    await expect(page.locator('.screensaver__video')).toHaveCount(1)
    await page.evaluate(()=>Lampa.Screensaver.stopSlideshow())
    await expect(page.locator('.screensaver-layer')).toBeHidden()
    expect(s.errors).toEqual([])
})

for(const detailsStatus of [200,404]){
    test('Back ignores delayed details with status '+detailsStatus,async({page})=>{
        const s=await boot(page,{detailsDelay:1500,detailsStatus})
        await page.evaluate(()=>Lampa.Activity.push({component:'full',id:101,method:'movie',source:'tmdb'}))
        await expect.poll(()=>s.requests.some(url=>/\/3\/movie\/101\?/.test(url))).toBe(true)
        await page.evaluate(()=>Lampa.Activity.back())
        await page.waitForTimeout(1700)
        expect(await page.evaluate(()=>Lampa.Activity.active().component)).toBe('main')
        await expect(page.locator('.full-start-new__title')).toHaveCount(0)
        expect(s.errors).toEqual([])
    })
}

test('telemetry positive control proves the request observer sees the enabled path', async({page})=>{
    const s = await boot(page,{telemetry:true})
    await expect.poll(()=>s.requests.filter(url=>/\/api\/metric\//.test(url)).length).toBeGreaterThan(0)
    expect(s.errors).toEqual([])
})

test('disabled telemetry does not prevent explicit CUB history access', async({page})=>{
    const s = await boot(page)
    const total = await page.evaluate(()=>new Promise((resolve,reject)=>{
        Lampa.Storage.set('account',{token:'browser-fixture-only',profile:{id:7}},true)
        Lampa.Account.Api.watchHistory({page:1},data=>resolve(data.total),()=>reject(new Error('fixture history failed')))
    }))
    expect(total).toBe(1)
    expect(s.requests.some(url=>url.includes('/api/history/list'))).toBe(true)
    expect(s.requests.filter(url=>forbidden.test(url))).toEqual([])
    expect(s.errors).toEqual([])
})

for(const telemetry of [false,true]){
    test('achievement API and navigation require separate consent; telemetry='+telemetry,async({page})=>{
        const s=await boot(page,{telemetry,achievements:true})
        const state=await page.evaluate(async()=>{
            Lampa.Storage.set('account',{id:5,token:'browser-fixture-only',profile:{id:7}},true)
            Lampa.Storage.set('account_use',true,true)
            const api=Lampa.Account.Achievements
            api.event('speed')
            api.flush()
            api.finish('movie_101')
            const list=await new Promise(resolve=>api.list(()=>resolve(true),()=>resolve(false)))
            const history=await new Promise((resolve,reject)=>Lampa.Account.Api.watchHistory({page:1},data=>resolve(data.total),()=>reject(new Error('fixture history failed'))))
            return {list,history,component:!!Lampa.Component.get('achievements')}
        })
        expect(state).toEqual({list:telemetry,history:1,component:telemetry})
        if(telemetry){
            await expect.poll(()=>s.requests.filter(url=>achievementsTraffic.test(url)).length).toBe(3)
            await page.evaluate(name=>{
                Lampa.Storage.set('account',{id:5,token:'browser-fixture-only',profile:{id:7,name}},true)
                Lampa.Account.Profile.select(()=>{})
            },profileName)
            await expect(page.locator('.selectbox-item__title').filter({hasText:profileName})).toHaveCount(1)
            await expect(page.locator('.selectbox-item__subtitle').filter({hasText:profileName})).toHaveCount(1)
            await expect(page.locator('fixture-name')).toHaveCount(0)
        }
        else expect(s.requests.filter(url=>achievementsTraffic.test(url))).toEqual([])
        expect(s.errors).toEqual([])
    })
}

async function overflowingPreference(page,key,value){
    await page.evaluate(({key,value})=>{
        const original=Storage.prototype.setItem
        Storage.prototype.setItem=function(name,data){
            if(name===key)throw new DOMException('fixture quota','QuotaExceededError')
            return original.call(this,name,data)
        }
        try{Lampa.Storage.set(key,value)}
        finally{Storage.prototype.setItem=original}
    },{key,value})
    await expect.poll(()=>page.evaluate(key=>Lampa.Cache.getData('storage',key).then(row=>row && row.value),key)).toBe(JSON.stringify(value))
}

async function reloadedCatalog(page){
    await page.reload()
    await expect(page.locator('.card__title').filter({hasText:'Smoke movie'}).first()).toBeVisible()
}

test('reserved settings survive reload, a local replacement and erase',async({page})=>{
    const s=await boot(page),key='astronaut_preferences_probe'
    const saved={source:'fixture',favorite:[101],progress:{seconds:1234},enabled:false}
    await overflowingPreference(page,key,saved)
    await reloadedCatalog(page)
    expect(await page.evaluate(key=>Lampa.Storage.get(key),key)).toEqual(saved)
    await page.evaluate(key=>Lampa.Storage.set(key,{updated:true}),key)
    // IDB-first (5bb5b3d1): успешная локальная запись ОБНОВЛЯЕТ авторитетную строку, а не вытесняет её;
    // стирание строки остаётся только за erase() — ниже он и проверен на null
    await expect.poll(()=>page.evaluate(key=>Lampa.Cache.getData('storage',key).then(row=>row && row.value),key)).toBe('{"updated":true}')
    await reloadedCatalog(page)
    expect(await page.evaluate(key=>Lampa.Storage.get(key),key)).toEqual({updated:true})
    await overflowingPreference(page,key,{eraseFromReserve:true})
    await reloadedCatalog(page)
    await page.evaluate(key=>Lampa.Storage.erase(key),key)
    await expect.poll(()=>page.evaluate(key=>Lampa.Cache.getData('storage',key),key)).toBe(null)
    await reloadedCatalog(page)
    expect(await page.evaluate(key=>Lampa.Storage.get(key,'missing'),key)).toBe('missing')
    expect(s.errors).toEqual([])
    expect(s.requests.filter(url=>forbidden.test(url))).toEqual([])
})

test('cache cleanup keeps reserved preferences in real IndexedDB',async({page})=>{
    const s=await boot(page),key='astronaut_preferences_probe'
    const saved={syncEnabled:true,provider:'fixture'}
    await overflowingPreference(page,key,saved)
    await page.evaluate(()=>Lampa.Cache.clearAll(['storage']))
    await reloadedCatalog(page)
    expect(await page.evaluate(key=>Lampa.Storage.get(key),key)).toEqual(saved)
    expect(s.errors).toEqual([])
})

test('request cache older than 30 days is pruned on start, non-matching and fresh entries survive',async({page})=>{
    const s=await boot(page)
    const stale=Date.now()-31*864e5

    // писатели db.js всегда ставят time сами — просроченную запись кладём напрямую в 'other'
    await page.evaluate(stale=>new Promise((resolve,reject)=>{
        const open=indexedDB.open('lampa_cache',7)
        open.onerror=()=>reject(open.error||new Error('open failed'))
        open.onsuccess=()=>{
            const db=open.result,transaction=db.transaction(['other'],'readwrite'),store=transaction.objectStore('other')
            store.put({key:'request_e2e_stale',value:'gone',time:stale})
            store.put({key:'request_e2e_fresh',value:'kept',time:Date.now()})
            store.put({key:'account_bookmarks_e2e_probe',value:'kept',time:stale})
            transaction.oncomplete=()=>{db.close();resolve()}
            transaction.onabort=()=>reject(transaction.error||new Error('put aborted'))
        }
    }),stale)

    await reloadedCatalog(page)

    const read=key=>page.evaluate(key=>Lampa.Cache.getData('other',key),key)

    // prune (039fa5dc) — fire-and-forget после открытия базы на старте; ждём фактического удаления
    await expect.poll(()=>read('request_e2e_stale'),{timeout:15000}).toBeNull()
    expect(await read('request_e2e_fresh')).toBe('kept')
    expect(await read('account_bookmarks_e2e_probe')).toBe('kept')
    expect(s.errors).toEqual([])
})

test('a real IndexedDB transaction abort retains the old local value',async({page})=>{
    const s=await boot(page),key='astronaut_abort_probe'
    const outcome=await page.evaluate(async key=>{
        Lampa.Storage.set(key,'old')
        const originalSet=Storage.prototype.setItem
        const db=Lampa.Cache.db,originalTransaction=db.transaction
        let requestSucceeded=false
        Storage.prototype.setItem=function(name,value){
            if(name===key)throw new DOMException('fixture quota','QuotaExceededError')
            return originalSet.call(this,name,value)
        }
        db.transaction=function(...args){
            const tx=originalTransaction.apply(this,args)
            if(args[1]==='readwrite' && Array.from(args[0]).includes('storage')){
                const originalStore=tx.objectStore
                tx.objectStore=function(name){
                    const store=originalStore.call(this,name),originalPut=store.put
                    store.put=function(...values){
                        const request=originalPut.apply(this,values)
                        request.addEventListener('success',()=>{requestSucceeded=true;tx.abort()},{once:true})
                        return request
                    }
                    return store
                }
            }
            return tx
        }
        try{
            const restored=await Lampa.Storage.restore(key,'new')
            return {restored,requestSucceeded,local:localStorage.getItem(key),value:Lampa.Storage.get(key)}
        }
        finally{
            Storage.prototype.setItem=originalSet
            db.transaction=originalTransaction
        }
    },key)
    expect(outcome).toEqual({restored:false,requestSucceeded:true,local:'old',value:'old'})
    await reloadedCatalog(page)
    expect(await page.evaluate(key=>Lampa.Storage.get(key),key)).toBe('old')
    expect(s.errors).toEqual([])
})

test.afterEach(async({page},info)=>{
    if(info.status !== info.expectedStatus){
        await info.attach('page-state',{body:Buffer.from(await page.locator('body').innerText()),contentType:'text/plain'})
    }
})

test('VIDAA HLS diagnostics show measured rates and remember the next engine without reloading',async({page})=>{
    await page.addInitScript(()=>Object.defineProperty(navigator,'userAgent',{value:navigator.userAgent+' Hisense VIDAA'}))
    const s=await boot(page,{vidaa:true})
    await page.waitForFunction(()=>window.Hls)
    await page.evaluate(()=>{
        const Base=window.Hls
        window.Hls=class extends Base{
            static isSupported(){return true}
            loadSource(){window.fixtureStream=this}
            attachMedia(){}
        }
        Lampa.Storage.set('player_hls_method','hlsjs')
        Lampa.Player.play({launch_player:'inner',url:'https://fixture.invalid/movie.m3u8?secret=private'})
        fixtureStream.trigger(Hls.Events.FRAG_LOADED,{frag:{type:'main',duration:4,stats:{loaded:3000000,loading:{start:0,end:500}}}})
        $('.player-panel__playinfo').trigger('hover:enter')
    })
    const panel=page.locator('.playback-info')
    await expect(panel).toBeVisible()
    await expect(panel).toContainText('48.00 Mbps')
    await expect(panel).toContainText('6.00 Mbps')
    await expect(panel.locator('.playback-info__line').filter({hasText:'FPS'})).toContainText('Unavailable')
    await expect(panel.locator('.playback-info__line').filter({hasText:'Dropped frames'})).toContainText('Unavailable')
    await expect(panel).not.toContainText('private')
    await page.evaluate(()=>Lampa.Controller.move('right'))
    await expect(panel).toContainText('Native HLS')
    expect(await page.evaluate(()=>{
        const info=Lampa.PlayerVideo.onlineInfo()
        return [info.engine,Lampa.Storage.get(info.options.key)]
    })).toEqual(['HLS.js','native'])
    await page.evaluate(()=>Lampa.Controller.back())
    await expect(panel).toBeHidden()
    expect(s.requests.filter(url=>url.includes('fixture.invalid/movie'))).toEqual([])
    expect(s.errors).toEqual([])
})

// Волна 1 (аудит 2027-01): обязательные e2e-кейсы поверх boot()-харнесса.
// (i) сокет-терминал: пустой сохранённый код доступа не должен активировать ответ серверу
// (e98c9c05); (ii) /watch на CUB только при включённой телеметрии (dec290f2);
// (iii) public/youtube.html обязан отдаваться из собранного образа (regression gulp sync_web).
test('socket terminal ignores an empty saved access code but answers a matching eval',async({page})=>{
    const s=await boot(page,{socket:true,telemetry:false})
    await expect.poll(()=>s.frames.some(frame=>frame.method==='start')).toBe(true)
    s.frames.length=0
    // положительный контроль: терминал реально жив — совпавший непустой код получает terminal_result
    await page.evaluate(code=>Lampa.Storage.set('terminal_access',code,true),'browser-fixture-code')
    s.sendFrame({method:'terminal_eval',data:{code:'browser-fixture-code',eval:'1+1'}})
    await expect.poll(()=>s.frames.some(frame=>frame.method==='terminal_result')).toBe(true)
    // регресс e98c9c05: пустой сохранённый код + пустой входящий код не должен отвечать
    s.frames.length=0
    await page.evaluate(()=>Lampa.Storage.erase('terminal_access'))
    s.sendFrame({method:'terminal_activate',data:{code:''}})
    await page.evaluate(()=>Lampa.Socket.send('timeline',{time:99}))
    await expect.poll(()=>s.frames.some(frame=>frame.method==='timeline')).toBe(true)
    expect(s.frames.some(frame=>frame.method==='terminal_result')).toBe(false)
    expect(s.errors).toEqual([])
})

test('history add posts the CUB watch endpoint only when telemetry is enabled',async({page})=>{
    const s=await boot(page,{telemetry:true})
    await page.evaluate(()=>Lampa.Favorite.add('history',{id:101,source:'tmdb'}))
    await expect.poll(()=>s.requests.filter(url=>/\/watch\?id=101&cat=movie(?:$|&)/.test(url)).length).toBeGreaterThan(0)
    expect(s.errors).toEqual([])
})

test('history add with telemetry disabled makes no CUB watch request',async({page})=>{
    const s=await boot(page)
    await page.evaluate(()=>Lampa.Favorite.add('history',{id:101,source:'tmdb'}))
    await expect.poll(()=>s.requests.filter(url=>/\/watch\?id=/.test(url)).length).toBe(0)
    expect(await page.evaluate(()=>Lampa.Favorite.get({type:'history'}).some(c=>c.id==101))).toBe(true)
    expect(s.requests.filter(url=>/\/watch\?id=/.test(url))).toEqual([])
    expect(s.errors).toEqual([])
})

test('built image serves the YouTube bridge page',async({page})=>{
    const response=await page.request.get('/youtube.html?bridgeId=fixture-bridge&videoId=test')
    expect(response.status()).toBe(200)
    expect(await response.text()).toContain('YouTube Bridge')
})
