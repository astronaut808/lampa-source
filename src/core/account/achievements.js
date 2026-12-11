import Api from './api'
import Permit from './permit'
import Storage from '../storage/storage'
import Utils from '../../utils/utils'
import Player from '../../interaction/player'
import Subscribe from '../../utils/subscribe'
import Socket from '../socket'
import Bell from '../../interaction/bell'
import Lang from '../lang'
import Manifest from '../manifest'
import CustomConfig from '../../custom/config'

/**
 * Достижения CUB. Считает и хранит сервер, здесь — запросы и отправка событий.
 * События плеера копятся в очереди и уходят пачкой после закрытия плеера (во время просмотра сеть не трогаем),
 * вне плеера — через несколько секунд. Очередь хранится в Storage, чтобы пережить закрытие приложения во время просмотра.
 * Отправка событий и досмотров — только при включённой синхронизации (Permit.sync), как у тайм-кодов.
 */

let listener = Subscribe()

let queue    = {}     // {type: count} текущего профиля
let owner    = ''     // профиль, к которому относится очередь: account.id + '_' + profile.id
let sending  = false
let timer
let profile_epoch = 0
let session
let finished = {}     // досмотры, уже отправленные в этом запуске: ключ → время

let DELAY   = 3000                // вне плеера — отправка через 3 с (несколько реакций подряд — одна пачка)
let TYPES   = ['skip', 'speed', 'subtitles', 'normalization', 'external', 'reaction']
let REPEAT  = 1000 * 60 * 60 * 6  // повтор того же досмотра сервер отсекает за 6 ч, не шлём его и сами
let MAX     = 100                 // больше 100 событий одного типа не копим: сервер всё равно засчитывает с дневным лимитом

let unlocked = []     // новые достижения из сокета, ещё не показанные: [{code, level, max}]
let shown    = {}     // уже показанные в этом запуске: code_level → true (сокет может повторить событие при переподключении)
let showing  = false
let gather              // таймер сбора пачки: сокет присылает достижения одно за другим
let NOTICE   = 3      // больше трёх уведомлений за раз не показываем, как и сервер не шлёт

function init(){
    if(!CustomConfig.cubAchievementsEnabled) return

    restore()

    // плеер закрыт — отправить накопленное за просмотр и показать достижения, полученные во время просмотра
    Player.listener.follow('close', ()=>{
        flush()
        notify()
    })

    // CUB шлёт notice: {events: [{type: 'achievement', profile, achievement: {code, level, max}}]} (cub utils/notify.js)
    Socket.listener.follow('message', (result)=>{
        if(!result || result.method !== 'notice' || !result.data || !Array.isArray(result.data.events)) return

        result.data.events.forEach(receive)
    })

    // запуск во внешнем плеере (достижение «Внешний мир»); встроенный плеер при этом не открыт — уйдёт через DELAY или при следующем запуске
    Player.listener.follow('external', ()=>{
        event('external')
    })

    // сменили аккаунт или профиль — события старого профиля не отправить (заголовок profile уже другой), очередь сбрасывается
    Storage.listener.follow('change', (e)=>{
        if(e.name != 'account') return

        if(owner !== ownerId() || session.profile !== Permit.profile.id || (!owner && session.token !== Permit.token)) reset()
        else session = sessionScope()
    })

    // что не ушло из-за сети, уйдёт при следующем запуске
    if(count()) later()
}

function ownerId(){
    let account = Permit.account

    return account.id && account.profile ? account.id + '_' + account.profile.id : ''
}

function sessionScope(){
    return {token: Permit.token, profile: Permit.profile.id, epoch: profile_epoch}
}

function isCurrent(scope){
    return Permit.access && scope.token === Permit.token && scope.profile === Permit.profile.id && scope.epoch === profile_epoch
}

function tz(){
    return new Date().getTimezoneOffset()
}

function lang(){
    return Storage.get('language', 'ru')
}

function count(){
    let n = 0

    for(let type in queue) n += queue[type]

    return n
}

function save(){
    Storage.set('account_achievements_queue', {owner, queue}, true)
}

function restore(){
    let saved = Storage.get('account_achievements_queue', '{}')

    owner = ownerId()
    session = sessionScope()
    queue = {}

    if(saved && saved.owner && saved.owner == owner && saved.queue && typeof saved.queue == 'object'){
        for(let type in saved.queue){
            let value = parseInt(saved.queue[type]) || 0

            if(TYPES.indexOf(type) >= 0 && value > 0) queue[type] = Math.min(value, MAX)
        }
    }
}

function reset(){
    clearTimeout(timer)

    owner = ownerId()
    profile_epoch++
    session = sessionScope()
    queue = {}

    // не показанные достижения — прошлого профиля
    clearTimeout(gather)

    unlocked = []
    shown = {}

    save()
}

function later(){
    clearTimeout(timer)

    timer = setTimeout(flush, DELAY)
}

/**
 * Событие для достижений раздела «Плеер» и «Общение»
 * @param {string} type - skip | speed | subtitles | normalization | external | reaction
 * @param {integer} [add=1] - сколько раз
 */
function event(type, add){
    if(!CustomConfig.cubAchievementsEnabled || !Permit.sync || !ownerId() || TYPES.indexOf(type) == -1) return

    if(owner !== ownerId()) reset()

    queue[type] = Math.min((queue[type] || 0) + Math.max(1, parseInt(add) || 1), MAX)

    save()

    // во время просмотра — только копим, отправит закрытие плеера
    if(!Player.opened()) later()
}

/**
 * Отправить накопленные события одной пачкой. Ошибка сети — события возвращаются в очередь
 */
function flush(){
    if(!CustomConfig.cubAchievementsEnabled) return

    clearTimeout(timer)

    if(sending || !count() || Player.opened()) return

    if(!Permit.sync || owner !== ownerId()) return reset()

    let send_owner = owner
    let send_epoch = profile_epoch
    let send   = queue
    let events = []

    for(let type in send) events.push({type, count: send[type]})

    queue   = {}
    sending = true

    save()

    Api.load('achievements/event', {}, {
        events: JSON.stringify(events),
        tz: tz()
    }).then(()=>{
        // ответ с ошибкой данных (код 300) повторять бессмысленно — пачка отбрасывается
        sending = false

        if(count() && !Player.opened()) later()
    }).catch((e)=>{
        sending = false

        if(send_owner !== ownerId() || send_epoch !== profile_epoch || !Permit.sync){
            if(count() && Permit.sync && !Player.opened()) later()
            return
        }

        // нет токена — отправлять некуда
        if(e && e.decode_code == 403) return reset()

        if(owner == ownerId()){
            for(let type in send) queue[type] = Math.min((queue[type] || 0) + send[type], MAX)

            save()
        }
    })
}

/**
 * Ключ карточки для CUB: movie_603 / tv_1399; только карточки TMDB и CUB
 * @param {object|string} card - карточка или ключ привязки тайм-кода (Timeline.link: у других источников в начале префикс — такие не подходят)
 * @returns {string}
 */
function cardKey(card){
    if(typeof card == 'string') return /^(movie|tv)_\d+$/.test(card) ? card : ''

    if(!card || !card.id) return ''

    let source = (card.source || 'tmdb') + ''

    if(source !== 'tmdb' && source !== 'cub') return ''

    let id = parseInt(card.id)

    if(!id || isNaN(id)) return ''

    return (card.original_name || card.name ? 'tv' : 'movie') + '_' + id
}

function hasPremium(){
    let user = Permit.user

    if(Storage.get('developer_nopremium', 'false')) return false

    return user.id ? Utils.countDays(Date.now(), user.premium) > 0 : false
}

/**
 * Досмотр фильма или серии без CUB Premium: с Premium сервер узнаёт о досмотре из тайм-кодов сам
 * @param {object|string} card - карточка или ключ movie_603 / tv_1399
 * @param {integer} [season] - сезон, 0 — спецвыпуски
 * @param {integer} [episode]
 */
function finish(card, season, episode){
    if(!CustomConfig.cubAchievementsEnabled || !Permit.sync || !ownerId() || hasPremium()) return

    let key = cardKey(card)

    if(!key) return

    let body = {card_id: key, tz: tz()}

    season  = parseInt(season)
    episode = parseInt(episode)

    if(key.indexOf('tv_') == 0 && !isNaN(season) && season >= 0){
        body.season = season

        if(!isNaN(episode) && episode > 0) body.episode = episode
    }

    let once = ownerId() + '_' + key + '_' + (body.season || 0) + '_' + (body.episode || 0)
    let now  = Date.now()

    if(finished[once] && now - finished[once] < REPEAT) return

    finished[once] = now

    Api.load('history/finish', {}, body).catch(()=>{
        // не дошло — при следующем досмотре можно отправить снова
        delete finished[once]
    })
}

/**
 * Событие сокета о новом достижении. Только для текущего профиля: на одном аккаунте профили — разные люди
 * @param {object} e - {type: 'achievement', profile, achievement: {code, level, max}}
 */
function receive(e){
    if(!CustomConfig.cubAchievementsEnabled) return

    if(!e || e.type !== 'achievement' || !e.achievement || typeof e.achievement.code !== 'string') return

    if(!Permit.access || parseInt(e.profile) !== parseInt(Permit.profile.id)) return

    let item = {
        code: e.achievement.code.slice(0, 32),
        level: parseInt(e.achievement.level) || 1,
        max: parseInt(e.achievement.max) || 1
    }

    let key = item.code + '_' + item.level

    if(shown[key] || unlocked.find(a=>a.code + '_' + a.level == key)) return

    unlocked.push(item)

    listener.send('unlock', {achievement: item})

    // события одной разблокировки приходят подряд — ждём немного и показываем их вместе, с общим ограничением NOTICE
    clearTimeout(gather)

    gather = setTimeout(notify, 1000)
}

function escapeHtml(str){
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * Показать накопленные достижения через Bell. Во время просмотра — ждём закрытия плеера, чтобы не мешать.
 * Названия и значки — из achievements/list (сервер отдаёт их на языке интерфейса), без сети — общий текст
 */
function notify(){
    if(!CustomConfig.cubAchievementsEnabled || !Permit.access || showing || !unlocked.length || Player.opened()) return

    showing = true
    let notice_session = sessionScope()

    // больше NOTICE за раз не показываем — об остальных расскажет экран достижений
    let items = unlocked.splice(0, unlocked.length).slice(0, NOTICE)

    items.forEach((item)=>{
        shown[item.code + '_' + item.level] = true
    })

    let draw = (list)=>{
        if(isCurrent(notice_session)) items.forEach((item)=>{
            let found  = list.find(a=>a.code == item.code) || {}
            let title  = found.title ? '<b>' + escapeHtml(found.title) + '</b>' : ''
            let level  = item.max > 1 ? Lang.translate('achievements_level').replace('{level}', item.level).replace('{max}', item.max) : ''
            let params = {
                type: 'achievement',
                text: Lang.translate('achievements_notice') + (title ? '<br>' + title : '') + (level ? '<br>' + level : ''),
                time: 8000
            }

            // значок с CUB (если не загрузился — убираем, без значка битой картинки); без списка — обычный значок Bell
            if(found.icon) params.icon = '<img src="' + escapeHtml(Utils.protocol() + Manifest.cub_domain + found.icon) + '" onerror="this.parentNode.removeChild(this)" />'

            Bell.push(params)
        })

        showing = false

        // пришли новые, пока загружался список
        if(unlocked.length){
            clearTimeout(gather)

            gather = setTimeout(notify, 1000)
        }
    }

    list((result)=>draw(result.achievements), ()=>draw([]))
}

function answer(result){
    return {
        achievements: Array.isArray(result.achievements) ? result.achievements : [],
        unlocked: parseInt(result.unlocked) || 0,
        total: parseInt(result.total) || 0
    }
}

function loadList(path, call, error){
    if(!CustomConfig.cubAchievementsEnabled || !Permit.access) return error && error({decode_code: 403})

    let request_session = sessionScope()
    let current = ()=>isCurrent(request_session)
    let fail = (result)=>{if(error) error(current() ? result : {decode_code: 403})}

    Api.load(path()).then((result)=>{
        if(current() && result && result.secuses) call(answer(result))
        else fail(result || {})
    }).catch(fail)
}

/**
 * Достижения текущего профиля
 * @param {function} call - {achievements, unlocked, total}
 * @param {function} [error]
 */
function list(call, error){
    return loadList(()=> 'achievements/list?lang=' + encodeURIComponent(lang()) + '&tz=' + tz(), call, error)
}

/**
 * Достижения друга (нужно его разрешение «Статистика»)
 * @param {integer} friend_id
 * @param {function} call - {achievements, unlocked, total}
 * @param {function} [error] - code 403 — раздел закрыт
 */
function friend(friend_id, call, error){
    return loadList(()=> 'friends/achievements?friend_id=' + parseInt(friend_id) + '&lang=' + encodeURIComponent(lang()), call, error)
}

export default {
    init,
    listener,
    event,
    flush,
    finish,
    list,
    friend,
    cardKey,
    receive
}
