import Utils from '../utils/utils'
import Manifest from '../core/manifest'
import CustomConfig from '../custom/config'

/**
 * Инициализация дополнительных библиотек
 * @returns {void}
 */
function init(){
    let include = []

    // Видео библиотеки: hls нужен сразу, dash и qrcode подгружаются лениво через Utils.ensureLib
    include.push(Utils.vendorUrl('hls/hls.js'))

    // Плагины различные — только при явно включённом LAMPA_SERVICES_PLUGINS_ENABLED (по умолчанию выключены)
    if(CustomConfig.servicesPluginsEnabled && !window.lampa_settings.iptv && window.lampa_settings.services){
        include.push(Utils.protocol() + Manifest.cub_domain + '/plugin/sport')
        include.push(Utils.protocol() + Manifest.cub_domain + '/plugin/tsarea')
    }

    // Плагин Shots включается явно через runtime-конфигурацию контейнера
    if(CustomConfig.shotsEnabled && window.location.hostname !== 'localhost' && !window.lampa_settings.iptv){
        include.push(Utils.protocol() + Manifest.cub_domain + '/plugin/shots')
    }

    Utils.putScriptAsync(include,()=>{})
}

export default {
    init
}
