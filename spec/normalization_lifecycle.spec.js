import {describe, expect, it, vi} from 'vitest'
import {loadBrowserModule} from './helpers/browser_module'

function harness({failGain=false, failPreset=false, failSourceConnection=false, noCanvas=false, legacyContext=false} = {}){
    let nodes=[], pending=new Map(), id=0
    let time=0
    const stored={player_normalization_preset:'normal'}
    const setting=vi.fn((key,fallback)=>stored[key] ?? fallback)
    const target={}
    function node(kind){
        const n={kind, links:[], gain:{value:1}, threshold:{}, knee:{},ratio:{},attack:{},release:{},frequency:{},Q:{},
            frequencyBinCount:512,
            connect(to){
                if(kind==='source' && failSourceConnection && to!==target) throw new Error('connection unsupported')
                this.links.push(to)
            },
            disconnect(){this.links=[]},
            getByteFrequencyData:vi.fn(), getFloatFrequencyData:vi.fn()}
        nodes.push(n)
        return n
    }
    let context
    const AudioContext=vi.fn(function(options){
        if(legacyContext && options) throw new Error('context options unsupported')
        context=this
        this.sampleRate=48000
        this.destination=target
        this.createAnalyser=()=>node('analyser')
        this.createGain=()=>{
            if(failGain || (failPreset && nodes.some(n=>n.kind==='compressor'))) throw new Error('gain unsupported')
            return node('gain')
        }
        this.createDynamicsCompressor=()=>node('compressor')
        this.createMediaElementSource=vi.fn(()=>node('source'))
    })
    const draw={clearRect:vi.fn(),fillRect:vi.fn()}
    const wrapper={find:()=>[{getContext:()=>noCanvas?null:draw}],append:vi.fn(),toggleClass:vi.fn(),remove:vi.fn()}
    const Normalization=loadBrowserModule('src/interaction/player/video/normalization.js',{
        Storage:{get:setting},window:{AudioContext,innerHeight:720,performance:{now:()=>time}},$:()=>wrapper,
        requestAnimationFrame:fn=>{pending.set(++id,fn); return id},
        cancelAnimationFrame:key=>pending.delete(key)
    })
    function frame(elapsed=32){
        time+=elapsed
        const [key,fn]=pending.entries().next().value
        pending.delete(key); fn()
    }
    return {Normalization,AudioContext,nodes,pending,stored,setting,target,frame,context:()=>context}
}

describe('normalization graph lifecycle',()=>{
    it('does no work before creation; keeps a single attach and cancels stale frames on destroy',()=>{
        let s=harness()
        expect(s.AudioContext).not.toHaveBeenCalled()
        expect(s.pending.size).toBe(0)
        let normal=new s.Normalization()
        normal.attach({}); normal.attach({})
        expect(s.context().createMediaElementSource).toHaveBeenCalledOnce()
        expect(s.nodes.some(n=>n.kind==='compressor')).toBe(false)
        s.stored.player_normalization_preset='loud'
        s.frame()
        expect(s.nodes.some(n=>n.kind==='compressor')).toBe(true)
        let stale=[...s.pending.values()][0]
        normal.destroy(); normal.destroy()
        let reads=s.setting.mock.calls.length
        s.stored.player_normalization_preset='voice'
        stale()
        expect(s.setting).toHaveBeenCalledTimes(reads)
        expect(s.pending.size).toBe(0)
        expect(s.nodes.every(n=>n.links.length===0)).toBe(true)
    })
    it('does not capture media if the base graph is unsupported',()=>{
        let s=harness({failGain:true})
        let normal=new s.Normalization()
        expect(()=>normal.attach({})).toThrow('gain unsupported')
        expect(s.context().createMediaElementSource).not.toHaveBeenCalled()
        expect(s.pending.size).toBe(0)
    })
    it('keeps the normal audio route if a new preset cannot be constructed',()=>{
        let s=harness({failPreset:true})
        let normal=new s.Normalization()
        normal.attach({})
        s.stored.player_normalization_preset='loud'
        s.frame()
        expect(s.nodes.find(n=>n.kind==='gain').links).toEqual([s.target])
        expect(s.nodes.find(n=>n.kind==='compressor').links).toEqual([])
        normal.destroy()
    })
    it('uses direct passthrough if connecting the captured source to its analyser fails',()=>{
        let s=harness({failSourceConnection:true})
        let normal=new s.Normalization()
        normal.attach({})
        expect(s.nodes.find(n=>n.kind==='source').links).toEqual([s.target])
        expect(s.pending.size).toBe(0)
        normal.destroy()
        expect(s.nodes.every(n=>n.links.length===0)).toBe(true)
    })
    it('can play and tear down an enabled preset without a meter canvas',()=>{
        let s=harness({noCanvas:true})
        s.stored.player_normalization_preset='loud'
        let normal=new s.Normalization()
        expect(()=>normal.attach({})).not.toThrow()
        normal.visible(true)
        expect(()=>s.frame()).not.toThrow()
        expect(s.nodes.find(n=>n.kind==='source').links).toHaveLength(1)
        expect(s.nodes.some(n=>n.links.includes(s.target))).toBe(true)
        normal.destroy()
        expect(s.nodes.every(n=>n.links.length===0)).toBe(true)
        expect(s.pending.size).toBe(0)
    })
    it('throttles spectrum analysis, and retries old AudioContext without options',()=>{
        let s=harness({legacyContext:true})
        let normal=new s.Normalization()
        normal.attach({})
        expect(s.AudioContext.mock.calls).toEqual([[{latencyHint:'playback'}],[]])
        let fft=s.nodes.find(n=>n.kind==='analyser').getByteFrequencyData
        expect(fft).toHaveBeenCalledOnce()
        s.frame(16)
        expect(fft).toHaveBeenCalledOnce()
        s.frame(16)
        expect(fft).toHaveBeenCalledTimes(2)
        normal.destroy()
    })
})
