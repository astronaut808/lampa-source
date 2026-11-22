import {describe, expect, it, vi} from 'vitest'
import Subscribe from '../src/utils/subscribe'
import {loadBrowserModule} from './helpers/browser_module'

function gst(enabled){
    const Player = {listener: Subscribe(), playdata: ()=>data}
    const requests = []
    const data = {torrent_hash: 'hash', url: 'http://server/gst/hash/master.m3u8?index=0'}
    const module = loadBrowserModule('src/interaction/player/gst_audio.js', {
        Player, CustomConfig: {externalTorrentAudioEnabled: enabled},
        Video: {listener: Subscribe(), video: ()=>({tagName: 'VIDEO'}), render: ()=>({find: ()=>({hasClass: ()=>false})})},
        Reguest: class {clear(){} timeout(){} silent(url){requests.push(url)}},
        Torserver: {url: ()=> 'http://server', toPlayUrl: url=>url}, SubsTorserver: {fileIndex: ()=>0},
        Platform: {is: ()=>false}, Storage: {field: ()=>false}, Panel: {setTracks: vi.fn()},
        Lang: {translate: key=>key}, languageName: value=>value, channelLayout: ()=>'', parseGst: value=>value,
        setTimeout, clearTimeout
    })
    module.init()
    Player.listener.send('start', data)
    return requests
}

describe('3.4.7 player safety opt-ins', ()=>{
    it('does not request optional external Gst audio by default', ()=>{
        expect(gst(false)).toHaveLength(1)
    })

    it('requests external Gst audio only after explicit opt-in', ()=>{
        expect(gst(true)).toHaveLength(2)
    })

    it('does not request direct external audio by default', ()=>{
        const Player = {listener: Subscribe()}
        const request = vi.fn()
        const module = loadBrowserModule('src/interaction/player/audio_external.js', {
            Player, CustomConfig: {externalTorrentAudioEnabled: false},
            Video: {listener: Subscribe(), video: ()=>({audioTracks: []})},
            Reguest: class {clear(){} timeout(){} silent=request},
            Torserver: {url: ()=> 'http://server'}, SubsTorserver: {available: ()=>true, fileIndex: ()=>0},
            Platform: {is: ()=>false}, Storage: {field: ()=>false}, Panel: {setTracks: vi.fn(),listener:Subscribe()},
            AudioSync: {start: vi.fn(), stop: vi.fn()}, Lang: {translate: key=>key}, Noty: {show: vi.fn()}, languageName: value=>value
        })
        module.init()
        Player.listener.send('start', {torrent_hash: 'hash', url: 'http://server/stream?index=0'})
        expect(request).not.toHaveBeenCalled()
    })

    it('does not let an old external-audio menu start audio in a new session', ()=>{
        const Player = {listener: Subscribe()}
        const requests = [], stop = vi.fn(), Noty = {show: vi.fn()}
        let lateFail
        const start = vi.fn((src, fail)=>{lateFail = fail})
        let syntheticEnabled = true
        const synthetic = {selected: true}
        Object.defineProperty(synthetic, 'enabled', {get: ()=>syntheticEnabled, set: value=>{syntheticEnabled = value}})
        const Video = {listener: Subscribe(), video: ()=>({audioTracks: []})}
        const panelListener = Subscribe()
        const module = loadBrowserModule('src/interaction/player/audio_external.js', {
            Player, CustomConfig: {externalTorrentAudioEnabled: true},
            Video,
            Reguest: class {clear(){} timeout(){} silent(url, success){requests.push({url, success})}},
            Torserver: {url: ()=> 'http://server'}, SubsTorserver: {available: ()=>true, fileIndex: ()=>0},
            Panel: {setTracks: tracks=>{module.tracks = tracks},listener:panelListener}, AudioSync: {start, stop},
            Platform: {is: ()=>false}, Storage: {field: ()=>false},
            Lang: {translate: key=>key}, Noty, languageName: value=>value
        })
        module.init()
        Player.listener.send('start', {torrent_hash: 'first', url: 'http://server/stream?index=0'})
        Video.listener.send('tracks', {tracks: [synthetic]})
        requests[0].success([{name: 'first.mp3', url: '/first.mp3'}])
        const old = module.tracks[1]
        old.enabled = true
        expect(start).toHaveBeenCalledOnce()
        start.mockClear()
        stop.mockClear()
        panelListener.send('audioselect',{track:synthetic})
        expect(stop).toHaveBeenCalledOnce()
        Player.listener.send('start', {torrent_hash: 'second', url: 'http://server/stream?index=0'})
        lateFail()
        old.enabled = true
        expect(start).not.toHaveBeenCalled()
        expect(Noty.show).not.toHaveBeenCalled()
    })
})
