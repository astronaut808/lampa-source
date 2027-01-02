import {describe,expect,test,vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

function setup(){
    let intervals=new Map(),seq=0
    const requests=[]
    const webOS={
        sdk_version:'6.0',
        service:{request:(uri,params)=>{
            requests.push(params)

            if(params.method=='subscribe'&&params.onSuccess)params.onSuccess({sourceInfo:{programInfo:[{
                numAudioTracks:1,audioTrackInfo:[{title:'Rus'}],
                numSubtitleTracks:1,subtitleTrackInfo:[{title:'Eng'}]
            }]}})
        }}
    }
    const create=loadBrowserModule('src/interaction/player/video/webos/parser.js',{
        Subtitles:{initialize:vi.fn()},
        Lang:{translate:s=>s},
        Subscribe:loadBrowserModule('src/utils/subscribe.js',{console:{log:vi.fn(),error:vi.fn()}}),
        webOS,console,
        setInterval:fn=>{const id=++seq;intervals.set(id,fn);return id},
        clearInterval:id=>intervals.delete(id),
        setTimeout:()=>1
    })
    const video={}
    const parser=new create(video)
    const events=[]

    parser.listener.follow('webos_subs',()=>events.push('subs')).follow('webos_tracks',()=>events.push('tracks'))
    parser.start()
    return {video,requests,events,tick(){[...intervals.values()].forEach(fn=>fn())},active(){return intervals.size}}
}
describe('WebOS parser mediaId search',()=>{
    test('finds tracks and subs when mediaId appears after the old 1.2s window',()=>{
        const s=setup()
        for(let i=0;i<16;i++)s.tick()
        expect(s.requests.some(r=>r.method=='subscribe')).toBe(false)
        s.video.mediaId='media-late'
        s.tick()
        const sub=s.requests.find(r=>r.method=='subscribe')
        expect(sub.parameters.mediaId).toBe('media-late')
        expect(s.events).toEqual(expect.arrayContaining(['subs','tracks']))
    })
    test('keeps scanning up to the ~10s ceiling, then stops the timers for good',()=>{
        const s=setup()
        for(let i=0;i<20;i++)s.tick()
        expect(s.active()).toBe(1)
        for(let i=0;i<14;i++)s.tick()
        expect(s.active()).toBe(0)
        s.video.mediaId='media-too-late'
        s.tick()
        expect(s.requests.some(r=>r.method=='subscribe')).toBe(false)
    })
})
