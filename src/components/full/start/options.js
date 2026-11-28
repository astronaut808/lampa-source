import Controller from '../../../core/controller'
import Select from '../../../interaction/select'
import Activity from '../../../interaction/activity/activity'
import Lang from '../../../core/lang'
import Friends from '../../../core/account/friends'
import Permit from '../../../core/account/permit'
import ContentPolicy from '../../../custom/content_policy'
import Keys from '../../../core/tmdb/keys'
import TMDB from '../../../core/api/sources/tmdb'
import Utils from '../../../utils/utils'
import Storage from '../../../core/storage/storage'

export default {
    onCreate: function(){
        this.html.find('.button--options').on('hover:enter',()=>{
            let options = []

            let restricted = Permit.child && (!Utils.canWatchChildren(TMDB.parsePG(this.card), Permit.profile.age) || ContentPolicy.adultCardRestricted(this.card, true, Storage.field('adult_content_view'), Keys.adultKeyword))
            if(!restricted) Lampa.Listener.send('full', {
                link: this,
                type:'options',
                props: this.props,
                options
            })

            // Select invokes item callbacks directly, so recheck after a profile switch.
            options.forEach((option,index)=>{
                if(typeof option.onSelect !== 'function') return
                let select = option.onSelect
                let card = this.card
                options[index] = {...option, onSelect: function(...args){
                    if(Permit.child && (!Utils.canWatchChildren(TMDB.parsePG(card), Permit.profile.age) || ContentPolicy.adultCardRestricted(card, true, Storage.field('adult_content_view'), Keys.adultKeyword))) return
                    return select.apply(this, args)
                }}
            })

            // Посоветовать друзьям: окно выбора друзей (Friends.recommend), только с аккаунтом и для карточек tmdb / cub
            if(Friends.canRecommend(this.card)){
                options.push({
                    title: Lang.translate(this.card.original_name || this.card.name ? 'friends_recommend_tv' : 'friends_recommend_movie'),
                    onSelect: ()=>{
                        Friends.recommend(this.card, 'content')
                    }
                })
            }

            if(!window.lampa_settings.disable_features.ai){
                if(options.length){
                    options.push({
                        title: Lang.translate('title_ai_assistant'),
                        separator: true,
                    })
                }

                options.push({
                    title: Lang.translate('title_recomendations'),
                    onSelect: ()=>{
                        Controller.toggle('content')

                        Activity.push({
                            url: '',
                            title: Lang.translate('title_recomendations'),
                            component: 'ai_recommendations',
                            card: this.card
                        })
                    }
                })

                options.push({
                    title: Lang.translate('title_facts'),
                    onSelect: ()=>{
                        Controller.toggle('content')

                        Activity.push({
                            url: '',
                            title: Lang.translate('title_facts'),
                            component: 'ai_facts',
                            card: this.card
                        })
                    }
                })
            }

            Select.show({
                title: Lang.translate('more'),
                items: options,
                onSelect: ()=>{
                    Controller.toggle('content')
                },
                onBack: ()=>{
                    Controller.toggle('content')
                }
            })
        })
    }
}
