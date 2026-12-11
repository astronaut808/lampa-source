import {describe, expect, it} from 'vitest'
import fs from 'node:fs'
import vm from 'node:vm'

const source=fs.readFileSync(new URL('../src/interaction/player.js',import.meta.url),'utf8')
function builders(appleTV=false){
    const start=source.indexOf('function resumeSeconds(')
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
