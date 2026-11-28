import Manifest from '../core/manifest'
import Utils from '../utils/utils'
import Platform from '../core/platform'
import Arrays from '../utils/arrays'
import Reguest from '../utils/reguest'
import CustomConfig from '../custom/config'
import Permit from '../core/account/permit'
import Android from '../core/android'

let network = new Reguest()
let list    = []
let map     = Object.create(null)
let loaded  = false
let loading = false
let waiting = []

/**
 * Можно ли открыть приложение Кинопоиск — только Android-приложение с AndroidJS.openBrowser, не в демо-режиме
 * @returns {boolean}
 */
function available(){
    if(!CustomConfig.kinopoiskEnabled || Permit.child || window.lampa_settings.disable_features.kinopoisk || window.lampa_settings.demo || window.lampa_settings.read_only || !Platform.is('android') || typeof AndroidJS === 'undefined' || typeof AndroidJS.openBrowser !== 'function') return false
    try{
        return parseInt(AndroidJS.appVersion().split('-').pop(), 10) >= 484
    }
    catch(error){return false}
}

function validLink(value){
    if(typeof value !== 'string') return false
    try{
        let url = new URL(value)
        return url.protocol === 'https:' && !url.username && !url.password && (url.hostname === 'kinopoisk.ru' || url.hostname.endsWith('.kinopoisk.ru'))
    }
    catch(error){return false}
}

function positiveId(value){
    if(typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return 0
    let id = Number(value)
    return Number.isSafeInteger(id) && id > 0 ? id : 0
}

/**
 * Загрузка списка карточек, которые смотрят в приложении Кинопоиск (CUB: static/filter/kinopoisk.json).
 * Список не нужен (не Android, выключено) или не загрузился — тоже считается загруженным, ожидающие получают пустой список.
 * @returns {void}
 */
function init(){
    if(loaded || loading || !available()) return
    loading = true

    network.timeout(1000 * 10)

    network.silent(Utils.protocol() + Manifest.cub_domain + '/api/kinopoisk/list', (data)=>{
        if(data && Arrays.isArray(data.results)){
            data.results.forEach((item)=>{
                if(!item || typeof item !== 'object' || !validLink(item.url)) return

                let cat = item.cat === 'movie' || item.cat === 'tv' ? item.cat : ''
                let id = positiveId(item.id)
                let kpid = positiveId(item.kpid)
                if(!(cat && id) && !kpid) return
                let entry = {id, cat, kpid, url: new URL(item.url).href}
                list.push(entry)

                if(id && cat) map[cat + '_' + id] = entry
                if(kpid) map['kp_' + kpid] = entry
            })
        }

        done()
    }, done)
}

/**
 * Список загружен (или не нужен) — вызвать всех ожидающих
 * @returns {void}
 */
function done(){
    if(loaded) return

    loaded = true
    loading = false

    let calls = waiting

    waiting = []

    calls.forEach((call)=>{
        try{
            call()
        }
        catch(e){
            console.log('Kinopoisk', 'ready error:', e.message)
        }
    })
}

/**
 * Выполнить, когда список загружен (или не нужен / не загрузился); если уже загружен — сразу
 * @param {function} call
 * @returns {void}
 */
function ready(call){
    if(loaded || !available()) call()
    else{
        waiting.push(call)
        init()
    }
}

/**
 * Убрать из списка DMCA карточки, которые смотрят на Кинопоиске: они открываются с кнопкой «Смотреть на Кинопоиске».
 * Вызывать в ready(), иначе список Кинопоиска может быть ещё пуст.
 * @param {array} dcma список DMCA [{id, cat}|{kpid}]
 * @returns {array} список без карточек Кинопоиска
 */
function allow(dcma){
    if(!list.length || !Arrays.isArray(dcma)) return dcma

    return dcma.filter((item)=>{
        if(item && item.id && item.cat && map[item.cat + '_' + item.id]) return false
        if(item && item.kpid && map['kp_' + item.kpid]) return false

        return true
    })
}

/**
 * Найти карточку в списке: по id TMDB и типу или по id Кинопоиска
 * @param {object} card карточка
 * @returns {object|null} {id, cat, kpid, url} или null
 */
function find(card){
    if(!card || !list.length || !available()) return null

    let tmdb = !card.source || card.source == 'tmdb' || card.source == 'cub'
    let cat  = card.name || card.number_of_seasons || card.first_air_date ? 'tv' : 'movie'
    let kpid = positiveId(card.kinopoisk_id || card.kp_id)
    let id   = positiveId(card.id)

    return (tmdb && id && map[cat + '_' + id]) || (kpid && map['kp_' + kpid]) || null
}

function open(card){
    let item = find(card)
    if(!item || !validLink(item.url)) return false
    Android.openBrowser(item.url)
    return true
}

export default {
    init,
    ready,
    find,
    open,
    allow
}
