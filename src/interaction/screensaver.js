import Subscribe from '../utils/subscribe'
import Keypad from "../core/keypad"
import Storage from "../core/storage/storage"

import Nature from './screensaver/nature'
import Chrome from './screensaver/chrome'
import Cub from './screensaver/cub'
import Aerial from './screensaver/aerial'

/**
 * Скринсейвер
 * @class
 * @returns {Screensaver}
 */
class Screensaver{
    constructor(){
        this.listener = Subscribe()

        this.enabled = false
        this.worked  = false

        this.screensaver
        this.timer

        this.time_reset = 0
        this.time_start = 0

        this.class_list = {
            nature: Nature,
            chrome: Chrome,
            cub: Cub,
            aerial: Aerial
        }
    }

    init(){
        this.html = $('<div class="screensaver-layer"></div>')

        this.html.on('click',this.stop.bind(this))

        $('body').append(this.html)

        this.resetTimer()

        Keypad.listener.follow('keydown',(e) => {
            this.resetTimer()

            if(this.worked) {
                this.stopSlideshow()

                e.event.preventDefault()
            }
        })

        Keypad.listener.follow('keyup',(e) => {
            if(this.worked) e.event.preventDefault()
        })

        $(window).on('mousedown',(e)=>{
            this.resetTimer()
        })

        $(window).on('focus',this.resetTimer.bind(this))
    }

    toggle(enabled){
        this.enabled = enabled

        this.resetTimer()
    
        this.listener.send('toggle',{status: this.enabled})
    }

    enable(){
        this.toggle(true)
    }

    disable(){
        this.toggle(false)
    }

    isWorked(){
        return this.enabled ? this.worked : this.enabled
    }

    stop(){
        if(this.isWorked()) this.stopSlideshow()
    }

    show(type, params){
        clearTimeout(this.timer)
        this.timer = null

        this.html.stop(true, true)

        // An old fade-out callback must never own a newly opened screensaver.
        if(this.screensaver) this.screensaver.destroy()

        this.listener.send('start',{})

        let select = Storage.field('screensaver_type')

        if(typeof type == 'string') select = type

        let Class = Chrome

        if(this.class_list[select]) Class = this.class_list[select]

        this.screensaver = new Class(params)
        this.screensaver.create()

        this.html.append(this.screensaver.render())

        this.html.fadeIn(300)

        this.worked = true
    }

    resetTimer(){
        // resetTimer зовётся на каждый timeupdate (~4/с) — для обратного отсчёта простоя грубость в 5с допустима
        // (аудит ч.2 №10). Троттлинг действует, только пока показ вообще возможен: выключение или показ
        // обязаны снять взведённый таймер немедленно. Во время слайдшоу this.timer == null,
        // поэтому перевод взвода после show()/stopSlideshow() происходит немедленно
        const eligible = Storage.field('screensaver') && this.enabled && !this.worked

        if(eligible && this.timer && Date.now() - this.time_reset < 5000) return

        clearTimeout(this.timer)
        this.timer = null

        this.time_reset = Date.now()

        if(!eligible) return

        let timeout = 1000 * 60 * Storage.field('screensaver_time')

        this.timer = setTimeout(()=>{
            this.timer = null
            //для ведра, когда в лампе появляетя фокус срабатывает таймер
            if(Date.now() - this.time_reset <= timeout + 100) this.show()
            else this.resetTimer()
        }, timeout)
    }

    stopSlideshow(){
        let screensaver = this.screensaver
        this.worked = false
        this.screensaver = false

        if(screensaver){
            // Stop async work now, but keep the departing view until its fade ends.
            if(screensaver.quiesce) screensaver.quiesce()

            this.html.stop(true, true).fadeOut(300,()=>{
                this.html.removeClass('visible')
                screensaver.destroy()
            })
        }
    
        this.resetTimer()

        this.listener.send('stop',{})
    }
}


export default new Screensaver()
