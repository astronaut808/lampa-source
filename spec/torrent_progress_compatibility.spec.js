import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {describe,expect,it,vi} from 'vitest'

function harness(){
    const source=readFileSync(new URL('../src/interaction/torrent.js',import.meta.url),'utf8')
        .replace(/^import .*$/gm,'').replace('export default','globalThis.moduleResult =')
    const requests=[],update=vi.fn(),send=vi.fn(),settings={enabled:true}
    const context={
        Storage:{field:()=>settings.enabled},Timeline:{update},
        Torserver:{viewed:(...args)=>requests.push(args),drop:vi.fn(),clear:vi.fn()},
        Controller:{toggle:vi.fn()},Lampa:{Listener:{send}},
        document:{removeEventListener:vi.fn()},clearInterval:vi.fn()
    }
    vm.runInNewContext(source+`
        moduleResult.refreshViewed = refreshViewed
        moduleResult.close = close
        moduleResult.setContext = hash=>{SERVER={hash};viewed_revision++;viewed_pending=false;return viewed_revision}
    `,context)
    const module=context.moduleResult
    const revision=module.setContext('first')
    const view={duration:100,time:0}
    const views={0:{view,duration:100,server:0,element:{id:1}}}
    const params={movie:{id:7}}
    return {module,revision,views,view,params,requests,update,send,settings}
}

describe('TorrServer viewed progress isolation',()=>{
    it('keeps polling opt-in and ignores missing or outdated torrent contexts',()=>{
        const s=harness()
        s.settings.enabled=false
        s.module.refreshViewed(s.views,s.params,'first',s.revision)
        s.settings.enabled=true
        s.module.refreshViewed(s.views,s.params,'other',s.revision)
        s.module.refreshViewed(s.views,s.params,'first',s.revision-1)
        expect(s.requests).toHaveLength(0)
    })

    it('updates valid progress, avoids overlapping requests and suppresses unchanged values',()=>{
        const s=harness()
        s.module.refreshViewed(s.views,s.params,'first',s.revision)
        s.module.refreshViewed(s.views,s.params,'first',s.revision)
        expect(s.requests).toHaveLength(1)
        s.requests[0][1]([{file_index:0,timecode:42}])
        expect(s.update).toHaveBeenCalledWith(expect.objectContaining({time:42,percent:42}))
        // upstream 3.5.8 baseline: the last updated episode is announced to the torrent_file listener (My Torrents history)
        expect(s.send).toHaveBeenCalledWith('torrent_file',expect.objectContaining({type:'onviewed',element:s.views[0].element,params:s.params}))
        s.module.refreshViewed(s.views,s.params,'first',s.revision)
        s.requests[1][1]([{file_index:0,timecode:42}])
        expect(s.update).toHaveBeenCalledOnce()
    })

    it.each(['next','close','disabled'])('ignores a late progress response after %s',change=>{
        const s=harness()
        s.module.refreshViewed(s.views,s.params,'first',s.revision)
        if(change==='next')s.module.setContext('second')
        if(change==='close')s.module.close()
        if(change==='disabled')s.settings.enabled=false
        s.requests[0][1]([{file_index:0,timecode:60}])
        expect(s.update).not.toHaveBeenCalled()
        expect(s.view.time).toBe(0)
    })

    it('releases a failed request without letting an old failure unlock the next torrent',()=>{
        const s=harness()
        s.module.refreshViewed(s.views,s.params,'first',s.revision)
        s.requests[0][2]()
        s.module.refreshViewed(s.views,s.params,'first',s.revision)
        expect(s.requests).toHaveLength(2)
        const revision=s.module.setContext('second')
        s.module.refreshViewed(s.views,s.params,'second',revision)
        s.requests[1][2]()
        s.module.refreshViewed(s.views,s.params,'second',revision)
        expect(s.requests).toHaveLength(3)
    })
})
