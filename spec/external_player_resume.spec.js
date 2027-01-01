import {describe, expect, it} from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

const source=fs.readFileSync(new URL('../src/interaction/player.js',import.meta.url),'utf8')
function builders(appleTV=false){
    // upstream 3.5.8 added externalFileName() just before the url builders; slice from it
    const start=source.indexOf('function externalFileName(')
    const end=source.indexOf('function externalPlayer(',start)
    if(start<0 || end<0) throw new Error('player helpers not found')
    return vm.runInNewContext(source.slice(start,end)+'\n({vidhubPlayUrl,senplayerPlayUrl})',{
        Platform:{is:name=>appleTV && name==='apple_tv'},
        Torserver:{toPlayUrl:url=>url},Utils:{clearHtmlTags:value=>String(value).replace(/<[^>]*>/g,'')}
    })
}

describe.each(['vidhubPlayUrl','senplayerPlayUrl'])('%s',name=>{
    it.each([[0,1,'36'],[0,0.1,'3'],[0,2,'72'],[1,10,'1'],[42,0,'42'],[0,100,null],[3600,100,null],[5000,50,null],[Infinity,0,null],[-1,0,null],[0,NaN,null]])('uses canonical seconds for time=%s percent=%s',(time,percent,position)=>{
        const url=new URL(builders()[name]({url:'https://fixture.invalid/movie?a=1&b=2',timeline:{time,percent,duration:3600}}))
        expect(url.pathname).toBe('/play')
        expect(url.searchParams.get('position')).toBe(position)
        expect(url.searchParams.get('url')).toBe('https://fixture.invalid/movie?a=1&b=2')
    })
})

it('preserves deep-link scheme, escaped names and subtitles',()=>{
    let data={url:'https://fixture.invalid/movie',title:'<b>Фильм & 1</b>',subtitles:[{url:'https://fixture.invalid/sub?file=1&preload'}]}
    let {vidhubPlayUrl,senplayerPlayUrl}=builders(true)
    let vidhub=new URL(vidhubPlayUrl(data))
    expect(vidhub.protocol).toBe('open-vidhub:')
    expect(vidhub.searchParams.get('filename')).toBe('Фильм & 1')
    expect(vidhub.searchParams.get('sub')).toBe('https://fixture.invalid/sub?file=1&play')
    expect(senplayerPlayUrl(data)).toMatch(/^SenPlayer:\/\/x-callback-url\/play\?/)
    expect(new URL(senplayerPlayUrl(data)).searchParams.get('name')).toBe('Фильм & 1')
})

describe('one-off external desktop player override',()=>{
    function run({desktop=false,macOS=false,apple=false,override='other',pendingChoice='',saved='lampa',two=false,abortFirst=false}={}){
        const calls=[]
        const start=source.indexOf('function start(data, need, inner)')
        const end=source.indexOf('function getUrlQuality(',start)
        const playStart=source.indexOf('function play(data)')
        const playEnd=source.indexOf('function iptv(data)',playStart)
        const functions='let launch_player=pendingChoice, retained_pip_transition, work;\n'+source.slice(start,end)+source.slice(playStart,playEnd)+'\n({start,play})'
        const launch=vm.runInNewContext(functions,{
            pendingChoice,
            Platform:{is:name=>name==='apple' && apple,desktop:()=>desktop,macOS:()=>macOS},
            Storage:{field:key=>key==='player_nw_path'?'/Applications/mpv':saved},
            Video:{verifyTube:()=>false,url:()=>calls.push('inner')},
            Disclaimer:{needs:()=>false},
            launchExternalPlayer:()=>calls.push('apple-or-mac'),
            Preroll:{show:(data,next)=>next()},
            Torserver:{toPlayUrl:url=>url,gstWork:()=>false},
            ExternalPlayer:{PLAYER_TYPES:{MPV:'mpv'},openPlayer:()=>calls.push('mpv')},
            toggle:()=>{}, Timeline:{needToContinue:()=>{}},
            listener:{send:(name,event)=>{
                if(name==='external') calls.push(name)
                if(name==='create' && abortFirst){abortFirst=false;event.abort()}
            }}
        })
        const data={url:'https://fixture.invalid/movie',torrent_hash:'fixture'}
        if(override) data.launch_player=override
        if(two) launch.play(data)
        else launch.start(data,'torrent',()=>calls.push('inner'))
        expect(data.launch_player).toBeUndefined()
        if(two) launch.play(data)
        return calls
    }

    it('can launch the explicitly selected native player on macOS desktop',()=>{
        expect(run({desktop:true,macOS:true})).toEqual(['mpv','external'])
    })

    it('does not try desktop process launch on VIDAA, Safari or iPad',()=>{
        expect(run()).toEqual(['inner'])
        expect(run({macOS:true})).toEqual(['apple-or-mac'])
        expect(run({apple:true})).toEqual(['apple-or-mac'])
    })

    it('uses the saved setting for the next launch in the same session',()=>{
        expect(run({desktop:true,two:true})).toEqual(['mpv','external','inner'])
        expect(run({desktop:true,two:true,saved:'other'})).toEqual(['mpv','external','mpv','external'])
    })

    it('consumes both one-off input paths when a create listener cancels',()=>{
        expect(run({desktop:true,two:true,abortFirst:true})).toEqual(['inner'])
        expect(run({desktop:true,two:true,abortFirst:true,override:'',pendingChoice:'other'})).toEqual(['inner'])
    })
})
