import Reguest from '../../utils/reguest'
import Lang from '../../core/lang'
import Torserver from '../torserver'
import Player from '../player'
import Panel from './panel'
import Video from './video'
import SubsTorserver from './subtitles/torserver'
import {languageName, channelLayout} from './track_info'
import {parseGst} from './playback_info'
import Platform from '../../core/platform'
import Storage from '../../core/storage/storage'
import CustomConfig from '../../custom/config'

const EXTERNAL_BASE = 1000

let probe_net = new Reguest()
let audio_net = new Reguest()
let active    = false
let session   = 0
let transition = null
let revision = 0
let switching = false

function init(){
    Player.listener.follow('start', start)
    Player.listener.follow('destroy', stop)
    Video.listener.follow('destroy', ()=>{if(!switching) seekCancel()})
    Video.listener.follow('error', e=>{if(e.fatal) seekCancel()})
    Video.listener.follow('astronaut:command', e=>{
        if(!transition || e.reason === 'seek' || e.reason === 'source_load') return
        if(e.action === 'pause') transition.paused = true
        if(e.action === 'play') transition.paused = false
    })
}

function isActive(){
    return active
}

function isGst(data){
    return Boolean(data && data.torrent_hash && String(data.url || '').indexOf('/gst/') >= 0)
}

function currentAudio(url){
    let m = /[?&]audio=(\d+)/.exec(String(url || ''))

    return m ? parseInt(m[1]) : 0
}

function withAudio(url, index){
    url = String(url || '')

    if(/[?&]audio=\d*/.test(url)) return url.replace(/([?&]audio=)\d*/, '$1' + index)

    return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'audio=' + index
}

function seekCancel(){
    revision++

    if(transition){
        Video.listener.remove('loadeddata', transition.loaded)
        clearTimeout(transition.timer)
    }

    transition = null
}

function stop(){
    session++

    active = false

    probe_net.clear()
    audio_net.clear()

    seekCancel()
}

function trackLabel(tr){
    let parts = [tr.codec, channelLayout(tr.channels), tr.rate ? tr.rate / 1000 + ' kHz' : '']

    if(tr.title) parts.push(tr.title)

    return parts.filter(Boolean).join(' · ')
}

function switchAudio(data, index){
    let video = Video.video()

    if(!video || String(video.tagName || video.nodeName || '').toUpperCase() !== 'VIDEO') return

    let previous = transition
    let state = {
        time: previous ? previous.time : Math.max(0, Number(video.currentTime) || 0),
        paused: previous ? previous.paused : Boolean(video.paused),
        subtitles: previous ? previous.subtitles : !Video.render().find('.player-video__subtitles').hasClass('hide'),
        subtitleIndex: previous ? previous.subtitleIndex : Array.from(video.customSubs || video.textTracks || []).findIndex(sub=>sub.mode === 'showing' || sub.selected)
    }

    seekCancel()

    let mine = revision
    let playerSession = session
    const current = ()=>mine === revision && playerSession === session && Player.playdata() === data

    data.url = withAudio(data.url, index)

    state.loaded = ()=>{
        if(!current()) return

        if(state.time > 0) Video.to(state.time)
        if(!current()) return

        if(state.paused) Video.pause('audio_switch')
        if(!current()) return

        Video.subsview(state.subtitles)

        if(current()){
            clearTimeout(state.timer)
            Video.listener.remove('loadeddata', state.loaded)
            transition = null
        }
    }

    transition = state

    Video.listener.follow('loadeddata', state.loaded)

    state.timer = setTimeout(()=>{
        if(!current()) return

        Video.listener.remove('loadeddata', state.loaded)
        transition = null
    }, 65000)

    switching = true

    try{
        Video.destroy(true, true)

        if(!current()) return

        Video.subsview(state.subtitles)
        Video.url(Torserver.toPlayUrl(data.url), true, current, {
            paused: state.paused,
            subtitlesVisible: state.subtitles,
            subtitleIndex: state.subtitleIndex
        })
    }
    catch(error){
        if(current()){
            seekCancel()
            Video.listener.send('error', {error: Lang.translate('player_error_one'), fatal: true})
        }
    }
    finally{switching = false}
}

function escapeText(value){
    return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function externalItem(track){
    let lang  = track.lang && track.lang !== 'und' ? languageName(track.lang, Lang.translate, '') : ''
    let title = String(track.title || track.name || '').replace(/\.[a-z0-9]{2,4}$/i, '')

    return {
        language: escapeText(lang),
        name: '[ext]',
        label: escapeText(lang ? '[ext] ' + title : title),
        extra: {fourCC: escapeText(String(track.format || '').toUpperCase())}
    }
}

function show(data, embedded, external, mine){
    let items = embedded.map((tr, index)=>({
        audio: index,
        fields: {
            language: tr.lang ? languageName(tr.lang, Lang.translate, '') : '',
            label: trackLabel(tr)
        }
    }))

    if(!items.length && external.length) items.push({audio: 0, fields: {language: '', name: Lang.translate('player_audio_original'), label: ''}})

    external.forEach((track, position)=>{
        items.push({audio: EXTERNAL_BASE + position, fields: externalItem(track)})
    })

    if(items.length < 2) return

    let selected = currentAudio(data.url)

    if(!items.some(item=>item.audio == selected)) selected = items[0].audio

    let tracks = items.map((item)=>{
        let track = Object.assign({selected: item.audio == selected, ignore_translate: true}, item.fields)

        Object.defineProperty(track, 'enabled', {
            set: (v)=>{
                if(!v || item.audio == selected || mine !== session || Player.playdata() !== data) return

                selected = item.audio

                switchAudio(data, item.audio)
            },
            get: ()=> item.audio == selected
        })

        return track
    })

    active = true

    Panel.setTracks(tracks)
}

function start(data){
    stop()

    if(!isGst(data) || data.voiceovers || !Torserver.url()) return
    if((Platform.is('tizen') && Storage.field('player') === 'tizen') ||
       (Platform.is('orsay') && Storage.field('player') === 'orsay')) return

    let id = SubsTorserver.fileIndex(data)

    if(id < 0) return

    let mine     = session
    let embedded = null
    let external = CustomConfig.externalTorrentAudioEnabled ? null : []

    let ready = ()=>{
        if(mine !== session || embedded === null || external === null) return

        show(data, embedded, external, mine)
    }

    probe_net.timeout(8000)

    probe_net.silent(Torserver.url() + '/gst/' + encodeURIComponent(data.torrent_hash) + '/probe?index=' + id, (json)=>{
        if(mine !== session || Player.playdata() !== data) return

        const video = Video.video()

        if(!video || String(video.tagName || video.nodeName || '').toUpperCase() !== 'VIDEO') return

        let probe

        try{probe = parseGst(json)}catch(error){probe = null}

        embedded = probe ? probe.tracks.filter(tr=>tr.type == 'audio') : []

        ready()
    }, ()=>{
        if(mine !== session) return

        embedded = []

        ready()
    }, false, {dataType: 'json'})

    if(!CustomConfig.externalTorrentAudioEnabled) return

    audio_net.timeout(20000)

    audio_net.silent(Torserver.url() + '/audio/' + encodeURIComponent(data.torrent_hash) + '/' + id, (json)=>{
        if(mine !== session || Player.playdata() !== data) return

        external = Array.isArray(json) ? json.filter(Boolean) : []

        ready()
    }, ()=>{
        if(mine !== session) return

        external = []

        ready()
    }, false, {dataType: 'json'})
}

export default {
    init,
    isActive
}
