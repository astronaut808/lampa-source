import Manifest from './manifest'
import Request from '../utils/reguest'
import Storage from './storage/storage'
import Arrays from '../utils/arrays'
import Utils from '../utils/utils'
import TMDBProxy from './tmdb/proxy'
import CustomConfig from '../custom/config'

/**
 * Короче, постоянно пишут (почему нет картинок?)
 * Решил сделать автоматическую установку TMDB Proxy если регион RU
 */

let network = new Request()
let response_code = 'ru'

// LAMPA_REGION — фиксированный код страны без гео-запроса: любое значение кроме 'auto'
// берется как есть (trim/lowercase); значение из од пробелов становится falsy —
// это эквивалент 'auto', поедет сетевой путь (через RuntimeConfig.region || 'auto' пусто тут и не бывает)
let fixed_code = CustomConfig.region != 'auto' ? (CustomConfig.region + '').trim().toLowerCase() : null
let proxy_launched = false

function apply_fixed_region(){
    response_code = fixed_code

    // Для совместимости с Manifest.cub_domain
    window.vpn_region = response_code

    if((fixed_code == 'ru' || fixed_code == 'by') && !window.lampa_settings.disable_features.install_proxy && !proxy_launched){
        proxy_launched = true

        console.log('VPN', 'launch TMDB Proxy')

        TMDBProxy.init()
    }
}

function region(call){
    // LAMPA_REGION важнее lampa_settings.geo — без кэша Storage и сети
    if(fixed_code){
        apply_fixed_region()

        return call && call(fixed_code)
    }

    if(!window.lampa_settings.geo) return call && call(response_code)
    
    let reg = Storage.get('region','{}')

    Arrays.extend({
        time: 0
    })

    if(!reg.code || reg.time + 1000*60*60*24 < Date.now()){
        let extracted = (code)=>{
            code = code.trim().toLowerCase()
            code = code.length <= 2 ? code || 'ru' : 'ru'

            Storage.set('region',{
                code: code,
                time: Date.now()
            })

            call(code)
        }

        extract(extracted, (e,x)=>{
            console.warn('VPN', 'geo.' + Manifest.cub_domain + ' domain not responding', network.errorDecode(e,x))

            Storage.set('region',{
                code: Storage.field('language'),
                time: Date.now()
            })

            call(Storage.field('language'))
        })
    }
    else call(reg.code)
}

let extract = (call, error)=>{
    $.ajax({
        url: Utils.protocol() + 'geo.' + Manifest.cub_domain,
        type: 'GET',
        dataType: 'text',
        timeout: 8000,
        success: call,
        error: error
    })
}

function task(call){
    // LAMPA_REGION важнее lampa_settings.geo
    if(fixed_code){
        apply_fixed_region()

        return call && call()
    }

    if(!window.lampa_settings.geo) return call && call()

    extract((country)=>{
        console.log('VPN', 'geo.' + Manifest.cub_domain + ' domain responding ', country)

        country = country.trim().toLowerCase()
        
        if(country.length > 10){
            country = 'ru'

            console.warn('VPN', 'wrong response, use default ru')
        } 

        if((country == 'ru' || country == 'by' || country == '' || country.length > 10) && !window.lampa_settings.disable_features.install_proxy){
            console.log('VPN', 'launch TMDB Proxy')

            TMDBProxy.init()
        }

        response_code = country || 'ru'

        // Для совместимости с Manifest.cub_domain
        window.vpn_region = response_code

        call()
    }, (e,x)=>{
        console.warn('VPN', 'geo.' + Manifest.cub_domain + ' domain not responding:', network.errorDecode(e,x))

        if(!window.lampa_settings.disable_features.install_proxy){
            console.log('VPN', 'launch TMDB Proxy')

            TMDBProxy.init() //будем считать что если не ответил, то все равно запускаем
        }

        call()
    })
}

function is(need_array = []){
    return need_array.indexOf(response_code) >= 0
}

let vpn = {
    task,
    is
}

Object.defineProperty(vpn, 'region', {
    value: function(call) {
        region(call)
    },
    writable: false
})

Object.defineProperty(vpn, 'code', {
    value: function() {
        return response_code
    },
    writable: false
})


export default vpn