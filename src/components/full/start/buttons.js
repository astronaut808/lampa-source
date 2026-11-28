import Controller from '../../../core/controller'
import Select from '../../../interaction/select'
import Utils from '../../../utils/utils'
import Storage from '../../../core/storage/storage'
import Lang from '../../../core/lang'
import Extensions from '../../../interaction/extensions/extensions'
import ParentalControl from '../../../interaction/parental_control'
import Platform from '../../../core/platform'
import Kinopoisk from '../../../services/kinopoisk'
import Permit from '../../../core/account/permit'
import TMDB from '../../../core/api/sources/tmdb'
import Keys from '../../../core/tmdb/keys'
import ContentPolicy from '../../../custom/content_policy'

function childRestricted(card){
    return Permit.child && (!Utils.canWatchChildren(TMDB.parsePG(card), Permit.profile.age) || ContentPolicy.adultCardRestricted(card, true, Storage.field('adult_content_view'), Keys.adultKeyword))
}

export default {
    onCreate: function(){
        this.kinopoisk_destroyed = false
        Kinopoisk.ready(()=>{
            // Do not rebuild priority DOM nodes after Navigator captured its focus list.
            if(!this.kinopoisk_destroyed && !childRestricted(this.card) && Kinopoisk.find(this.card)) this.html.find('.button--play').removeClass('hide')
        })
    },
    onDestroy: function(){
        this.kinopoisk_destroyed = true
    },
    onPriorityButton: function(btn){
        let cont = this.html.find('.full-start-new__buttons')
        let clon = btn.clone()

        cont.find('.button--priority').remove()

        clon.addClass('button--priority').removeClass('view--torrent').on('hover:enter',()=>{
            if(childRestricted(this.card)) return
            btn.trigger('hover:enter')
        }).on('hover:long',()=>{
            clon.remove()

            Storage.set('full_btn_priority','')

            this.last = this.html.find('.button--play')[0]

            Controller.toggle('content')
        })

        cont.prepend(clon)
    },
    onGroupButtons: function(){
        let play = this.html.find('.button--play')
        let btns = this.html.find('.buttons--container > .full-start__button').not('.hide')

        let priority = Storage.get('full_btn_priority','') + ''

        if(priority){
            let priority_button

            btns.each(function(){
                let hash = Utils.hash($(this).clone().removeClass('focus').prop('outerHTML'))

                if(hash == priority) priority_button = $(this)
            })

            if(priority_button) this.emit('priorityButton', priority_button)
        }

        play.unbind().on('hover:enter',(e)=>{
            this.emit('watch', {})
        }).on('hover:focus', ()=>{
            this.last = play[0]
        })

        play.toggleClass('hide',!Boolean(btns.length || Kinopoisk.find(this.card)))
    },
    onWatch: function(context = {}){
        if(childRestricted(this.card)) return
        let kinopoisk = Kinopoisk.find(this.card)

        let priority = Storage.get('full_btn_priority','') + ''

        let btns = this.html.find('.buttons--container > .full-start__button').not('.hide').filter(function(){
            return Number.isInteger(context.season) || priority !== Utils.hash($(this).clone().removeClass('focus').prop('outerHTML'))
        })

        let can_add_source = window.lampa_settings.plugins_use && Platform.is('android')

        if(btns.length == 1 && !can_add_source && !kinopoisk){
            btns.trigger('hover:enter', [context])
        }
        else{
            let items = []

            btns.each(function(){
                let icon = $(this).find('svg').prop('outerHTML')

                items.push({
                    title: $(this).text(),
                    subtitle: $(this).data('subtitle'),
                    template: typeof icon == 'undefined' || icon == 'undefined' ? 'selectbox_item' : 'selectbox_icon',
                    icon: icon,
                    btn: $(this)
                })
            })

            if(kinopoisk) items.push({
                title: Lang.translate('full_watch_kinopoisk'),
                onSelect: ()=>{
                    if(this.kinopoisk_destroyed) return
                    Controller.toggle('content')
                    Kinopoisk.open(this.card)
                }
            })

            // Последний пункт — открыть Расширения, чтобы установить ещё источник
            if(can_add_source){
                items.push({
                    title: Lang.translate('full_add_source'),
                    template: 'selectbox_icon',
                    icon: '<svg><use xlink:href="#sprite-plus"></use></svg>',
                    add_source: true
                })
            }

            Select.show({
                title: Lang.translate('settings_rest_source'),
                items: items,
                onSelect: (a)=>{
                    if(this.kinopoisk_destroyed || childRestricted(this.card)) return
                    if(a.add_source){
                        Controller.toggle('content')

                        ParentalControl.personal('extensions',()=>{
                            Extensions.show()
                        }, false, true)
                    }
                    else a.btn.trigger('hover:enter', [context])
                },
                onLong: (a)=>{
                    if(a.add_source || !a.btn) return

                    Storage.set('full_btn_priority',Utils.hash(a.btn.clone().removeClass('focus').prop('outerHTML')))

                    this.emit('priorityButton', a.btn)
                },
                onBack: ()=>{
                    if(context.onBack) context.onBack()
                    else Controller.toggle('content')
                }
            })
        }
    }

}
