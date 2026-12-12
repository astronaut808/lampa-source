import Api from '../core/api/api'
import Main from '../interaction/items/main'
import Background from '../interaction/background'
import Utils from '../utils/utils'
import Router from '../core/router'
import StartupMetrics from '../utils/startup_metrics'
import ContentRows from '../core/content_rows'

/**
 * Компонент главной страницы
 * @param {object} object - Параметры компонента
 * @return {object} - Экземпляр компонента
 */
function component(object){
    let comp = Utils.createInstance(Main, object)
    let next = null

    comp.use({
        onCreate: function(){
            this.main_destroyed = false
            let ready = (data)=>{
                if(this.main_destroyed) return
                this.build(data)

                StartupMetrics.catalogReady()
            }
            let nextCall = Api.main(object, ready, status=>{
                if(!this.main_destroyed) this.empty(status)
            })

            if(typeof nextCall == 'function') next = nextCall
        },
        onBuild: function(){
            // Rows of extensions that load after the screen was built join it in place
            ContentRows.attach(object, (data, after)=>this.emit('insertLines', data, after))
        },
        onDestroy: function(){
            this.main_destroyed = true
            ContentRows.detach(object)
        },
        onNext: function(resolve, reject){
            if(next){
                ContentRows.loadingNext(object, true)
                let settle = callback=>(...args)=>{
                    try{
                        if(!this.main_destroyed) callback.apply(this, args)
                    }
                    finally{
                        ContentRows.loadingNext(object, false)
                    }
                }
                try {next(settle(resolve), settle(reject))}
                catch(error){
                    ContentRows.loadingNext(object, false)
                    throw error
                }
            }
            else reject.call(this)
        },
        onInstance: function(item, data){
            item.use({
                onMore: Router.call.bind(Router, 'category_full', data),
                onInstance: function(card, data){
                    card.use({
                        onEnter: Router.call.bind(Router, 'full', data),
                        onFocus: function(){
                            Background.change(Utils.cardImgBackground(data))
                        }
                    })
                }
            })
        }
    })

    return comp
}

export default component
