import {describe, expect, it} from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

// Регресс 12edd9a7: Platform.is('android') на уровне модуля в params.js упал в браузере
// (Safari: TypeError undefined is not an object (evaluating 'Storage.get')).
// Причина — существующий цикл rollup: app.js → platform.js → storage.js → params.js → platform.js:
// тело params исполняется до присваивания Storage-экспорта, ЛЮБОЙ вызов синглтона на верхнем
// уровне модуля крэшит весь бандл. Статический страж: парсер @babel/parser (пакет @babel/core в
// deps; у core parseSync теряет loc, поэтому берём parser напрямую) обходит Program body и
// структуры верхнего уровня (if/for/try/switch, инициализаторы let/const), НЕ заходя в тела функций.
const require = createRequire(import.meta.url)
const parser = require('@babel/parser')

const SET = ['Platform','Storage','VPN','Account','Mirrors','Plugins','Socket','Bell','Modal','Template','Controller','Lang']

// Документированный allowlist: хиты, существующие в апстрим-бейзлайне 42abbff7
// (проверено: git show 42abbff7:<file> — идентичный код на верхнем уровне, латентно безопасен
// из-за иного места в порядке исполнения; не образец для подражания).
const ALLOW = [
    { file: 'src/interaction/search/global.js', expr: 'Template.elem',
      reason: 'upstream-owned, предшествует 42abbff7; модуль исполняется после template.js в текущем порядке' },
]

function walkFiles(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walkFiles(p, out)
        else if (e.name.endsWith('.js')) out.push(p)
    }
    return out
}

function callHit(node) {
    const c = node.callee
    if (c && c.type === 'MemberExpression' && c.object.type === 'Identifier' && SET.includes(c.object.name)) {
        return c.object.name + '.' + (c.property.name || c.property.value)
    }
    return null
}

// loc у @babel/parser в этом окружении ленивый/ненадёжный — линия из offset (node.start)
function lineOf(src, node) {
    return src.slice(0, node.start).split('\n').length
}

function scanExpr(node, file, src, hits, seen = new Set()) {
    if (!node || typeof node !== 'object' || seen.has(node)) return
    seen.add(node)
    if (['FunctionExpression','ArrowFunctionExpression','ObjectMethod','ClassMethod'].includes(node.type)) return
    if (node.type === 'CallExpression') {
        const expr = callHit(node)
        if (expr) hits.push({ file, line: lineOf(src, node), expr })
    }
    for (const k of Object.keys(node)) {
        if (['loc','start','end','leadingComments','trailingComments','innerComments','extra','comments','tokens','range'].includes(k)) continue
        const v = node[k]
        if (Array.isArray(v)) { for (const x of v) if (x && x.type) scanExpr(x, file, src, hits, seen) }
        else if (v && v.type) scanExpr(v, file, src, hits, seen)
    }
}

function scanStatements(body, file, src, hits) {
    for (const st of body) {
        switch (st.type) {
            case 'ExpressionStatement': scanExpr(st.expression, file, src, hits); break
            case 'VariableDeclaration':
                for (const d of st.declarations) if (d.init) scanExpr(d.init, file, src, hits)
                break
            case 'IfStatement':
                scanExpr(st.test, file, src, hits)
                for (const b of [st.consequent, st.alternate]) if (b) b.type === 'BlockStatement' ? scanStatements(b.body, file, src, hits) : scanStatements([b], file, src, hits)
                break
            case 'ForStatement': case 'ForOfStatement': case 'ForInStatement': case 'WhileStatement':
                scanExpr(st.test || st.right, file, src, hits)
                if (st.body) scanStatements(st.body.type === 'BlockStatement' ? st.body.body : [st.body], file, src, hits)
                break
            case 'TryStatement':
                if (st.block) scanStatements(st.block.body, file, src, hits)
                if (st.handler && st.handler.body) scanStatements(st.handler.body.body, file, src, hits)
                if (st.finalizer) scanStatements(st.finalizer.body, file, src, hits)
                break
            case 'SwitchStatement':
                scanExpr(st.discriminant, file, src, hits)
                for (const c of st.cases || []) for (const cs of c.consequent || []) scanStatements([cs], file, src, hits)
                break
            case 'ExportNamedDeclaration':
                if (st.declaration) scanStatements([st.declaration], file, src, hits)
                break
            case 'ExportDefaultDeclaration':
                if (st.declaration && ['FunctionDeclaration','ClassDeclaration'].includes(st.declaration.type)) scanStatements([st.declaration], file, src, hits)
                else if (st.declaration) scanExpr(st.declaration, file, src, hits)
                break
        }
    }
}

describe('module init order (bundle-eval crash guard)', ()=>{
    it('no top-level calls into cyclic singletons in src/', ()=>{
        const root = path.resolve(new URL('../src', import.meta.url).pathname)
        const hits = []

        for (const f of walkFiles(root)) {
            const rel = path.relative(path.join(root, '..'), f).split(path.sep).join('/')
            const src = fs.readFileSync(f, 'utf8')
            const ast = parser.parse(src, { sourceType: 'module', errorRecovery: true })
            scanStatements(ast.program.body, rel, src, hits)
        }

        const violations = hits.filter(h => !ALLOW.some(a => a.file === h.file && a.expr === h.expr))

        expect(violations.map(v => `${v.file}:${v.line} ${v.expr}()`)).toEqual([])
    })
})
