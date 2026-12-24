/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * This file is part of XChain Platform. Licensed under the GNU Affero
 * General Public License v3.0 or later; see LICENSE.md.
 *
 **********************************************************************
 * Every function and syntax form, run on data that changes size while it runs
 *
 * One program per row, hooked place and direction. The receiver, one argument or one
 * element is replaced by a stand-in that runs contract code whenever the row converts,
 * reads, iterates or calls it. The k-th such moment runs the row again on the same data,
 * DEPTH calls deep, and the deepest one grows (or shrinks) the data. A row that measured
 * before that moment and builds after it is paid once and builds DEPTH times, so its
 * bytes for each unit of gas rise far above the schedule's eight. k moves through every
 * moment the row was seen to have. Everything built is kept in a global array.
 *
 * usage: node growth_hooks.js <part> <parts> [filter]   prints one JSON line of results
 * A heap reading holds garbage no collection has taken yet. A row that reads above LIMIT
 * is read again under --gc-global, where every collection is a full one.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { execFileSync } = require('child_process');
const RUN_SCRIPT = require.resolve('../../../helpers/deep_stack/run_script.js');
const { createVM, execute } = require('../../../fuzz/helpers/harness.js');
const { PRICE_TABLE } = require('../../../../src/index/armed_harness/allocation_surface/price_table.js');
const { EXERCISES, setupFor } = require('./sweep_exercises.js');
const { functionExpression, callIn, locate, CALL_ONLY } = require('./sweep_rows.js');

const DEPTH = 12, MOMENTS = 5;
// An empty contract holds 1.5 MiB; the rest is two eight-byte words for each unit of the gas ceiling.
const LIMIT = 17.5 * 1048576;
// The heap a row is read in. The limit in force brings a larger young space, whose
// uncollected garbage would hide what a row keeps.
const READING_HEAP_MB = 112;

// The stand-ins. hook(v) answers for v; grown says which size it answers with.
const PRELUDE = 'var DEPTH=' + DEPTH + ',lv=0,cnt=0,at=1,most=1,grown=false,UP=true,K=globalThis.keepAlive=[],edits=[];' +
    'var LONG="\\u0800".repeat(6000),WIDE=Array(3000).fill(1),PLAIN=[].values;' +
    'function keep(v){K[K.length]=v;if(typeof v==="string"&&v)v.charCodeAt(0)}' +
    'function change(to){var was=cnt;cnt=-1e9;grown=to;for(var i=0;i<edits.length;i++)edits[i](to);cnt=was}' +
    'function tick(){cnt++;if(cnt!==at)return;if(lv<DEPTH)go();else if(grown!==UP)change(UP)}' +
    'function go(){var was=cnt,r;cnt=0;lv++;try{r=step()}catch(e){r=e}if(cnt>most&&cnt<=' + MOMENTS + ')most=cnt;lv--;cnt=was;keep(r)}' +
    'function said(v){return !grown?v:typeof v==="number"?v+3000:typeof v==="string"?LONG:v}' +
    'function text(v){return {valueOf:function(){tick();return said(v)},toString:function(){tick();return said(v)}}}' +
    'function part(v){return {valueOf:function(){tick();return v},toString:function(){tick();return grown?LONG:"p"},get length(){tick();return grown?3000:1},get 0(){tick();return v},get 1(){tick();return v}}}' +
    'function watch(x,names){names.forEach(function(n){var f=x[n];x.__defineGetter__(n,function(){tick();return f})});return x}' +
    'function steps(x){x[Symbol.iterator]=function(){tick();var it=PLAIN.call(this);return {next:function(){tick();return it.next()}}};return x}' +
    'function list(v){var x=v.slice(0,3);edits.push(function(to){if(to)x.length=3000;else x.length=3});return x}' +
    'function like(v){return steps({get length(){tick();return grown?3000:2},get 0(){tick();return v[0]},get 1(){tick();return v[1]}})}' +
    'function bytes(){var b=new ArrayBuffer(8,{maxByteLength:24000});edits.push(function(to){b.resize(to?24000:8)});return b}' +
    'function table(x,add){edits.push(function(to){if(to)for(var i=0;i<1000;i++)add.call(x,i,i);else{x.clear();add.call(x,1,1)}});return x}' +
    'function setLike(){return {get size(){tick();return grown?3000:1},get has(){tick();return grown?Boolean:function(v){tick();return !!v}},get keys(){tick();return function(){tick();return grown?PLAIN.call([1,2]):{get next(){tick();return function(){tick();return {done:true}}}}}}}}' +
    'function fields(v){var x={};Object.keys(v).slice(0,3).forEach(function(k){x.__defineGetter__(k,function(){tick();return v[k]})});' +
        'edits.push(function(to){if(to)x[2500]=x[1020]=1;else{delete x[2500];delete x[1020]}});return x}' +
    // The same data without hooks, for the places beside the hooked one.
    'function beside(v){if(v===null||typeof v!=="object")return v;if(Array.isArray(v))return list(v);if(v instanceof Map)return table(new Map(v),Map.prototype.set);' +
        'if(v instanceof Set)return table(new Set(v),Set.prototype.add);if(v instanceof ArrayBuffer)return bytes();if(ArrayBuffer.isView(v)&&typeof v.fill==="function")return new Uint8Array(bytes());return v}' +
    'function call(f){return function(){tick();var r=f.apply(this,arguments);return !grown?r:typeof r==="string"?LONG:typeof r==="object"||r===true?r:WIDE}}' +
    // Views that follow their buffer, and collections, keep their own methods.
    'function hook(v,way){if(v===null||typeof v!=="object"&&typeof v!=="function")return text(v);if(typeof v==="function")return call(v);' +
        'if(Array.isArray(v))return way==="like"?like(v):way==="part"?(function(){var x=list(v);x[0]=part(v[0]);return x})():watch(steps(list(v)),["constructor"]);' +
        'if(v instanceof Map)return way==="like"?steps(table(new Map(v),Map.prototype.set)):table(new Map(v),Map.prototype.set);' +
        'if(v instanceof Set)return way==="like"?setLike():table(new Set(v),Set.prototype.add);' +
        'if(v instanceof ArrayBuffer)return watch(bytes(),["constructor"]);' +
        'if(ArrayBuffer.isView(v)&&typeof v.fill==="function")return watch(new Uint8Array(bytes()),["constructor"]);' +
        'if(v instanceof Error){["name","message","cause"].forEach(function(n){v.__defineGetter__(n,function(){tick();return grown?LONG:"n"})});return v}' +
        'return way==="like"?like([1,2]):fields(v)}';
const LOOP = 'for(var i=0;i<100000;i++){UP=GROWS;change(!UP);at=1+i%most;lv=0;go()}';
const WAYS = ['own', 'like', 'part'];

// The arguments of an exercise, split where no bracket or quote is open.
function splitArgs(text) {
    const parts = [];
    let depth = 0, quote = false, from = 0;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quote) { if (c === '\\') i++; else if (c === '"') quote = false; continue; }
        if (c === '"') quote = true;
        else if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) depth--;
        else if (c === ',' && depth === 0) { parts.push(text.slice(from, i)); from = i + 1; }
    }
    return text === '' ? [] : [...parts, text.slice(from)];
}

const program = (name, setup, step) => ['up', 'down'].map((way) => ({ name: name + ' ' + way,
    code: 'module.exports=function(){' + PRELUDE + setup + 'function step(){return ' + step + '}' + LOOP.replace('GROWS', String(way === 'up')) + '};' }));

// What each row is called with: its small exercise, or the large one where the small one
// has nothing to hook, and a constructor also with new.
const WEAK = { 'globalThis.WeakMap': '[[{},1]]', 'globalThis.WeakSet': '[{}]' };
const CONSTRUCTOR = /^globalThis\.(?!Symbol$|Iterator$)[A-Z]\w*$/;
function calls() {
    const out = [];
    for (const [path, price] of PRICE_TABLE) {
        const { small, large } = EXERCISES.get(path), bare = small[0] === 'none' && small[1] === '';
        const pair = path in WEAK ? ['none', WEAK[path]] : (bare && large ? large : small);
        if (price.class === 'refused' || (pair[0] === 'none' && pair[1] === '')) continue;
        out.push([path, path, pair]);
        if (CONSTRUCTOR.test(path) && pair[0] !== 'new') out.push([path + ' new', path, ['new', pair[1]]]);
    }
    return out;
}

function functionPrograms() {
    const out = [];
    for (const [name, path, [receiver, args]] of calls()) {
        const parts = splitArgs(args.replace(/^,/, '')), kind = locate(path)[0];
        const form = receiver === 'new' || CALL_ONLY.includes(path) || kind !== 'value' ? 'direct' : 'call';
        const places = [...(receiver === 'none' || receiver === 'new' ? [] : [-1]), ...parts.keys()];
        for (const place of places) for (const way of WAYS) {
            const source = (place < 0 ? receiver : parts[place]).replace(/#/g, '7');
            // Only an object has more than one stand-in.
            if (way !== 'own' && /^[("\d-]|^(true|false|null)$|^function/.test(source)) continue;
            const texts = [receiver, ...parts].map((p) => p.replace(/#/g, '7')), fixed = texts.map((p, i) => (i === place + 1 || (i === 0 && /^(none|new)$/.test(p)) ? '' : 'var p' + i + '=beside(' + p + ');')).join('');
            const names = texts.map((p, i) => (i === place + 1 ? 'hooked' : fixed.includes('var p' + i + '=') ? 'p' + i : p));
            const setup = setupFor(source + ' ' + receiver + ' ' + args) + 'var f=' + functionExpression(path) + ',hooked=hook(' + source + ',"' + way + '");' + fixed;
            out.push(...program(name + ' ' + (place < 0 ? 'receiver' : 'argument ' + place) + ' ' + way, setup, callIn(form, path, [names[0], names.slice(1).join()])));
        }
    }
    return out;
}

const L = 'var x=hook([1,2,3],"own");', LIKE = 'var x=hook([1,2,3],"like");', O = 'var x=hook({a:1,b:2},"own");', V = 'var b=bytes(),x=new Uint8Array(b);', M = 'var x=hook(new Map([[1,1]]),"own");';
const T = 'var t=text("k");', own = (body) => '(function(){' + body + '})()';
// Syntax that measures one thing and may run contract code before it is built.
const SYNTAX = {
    'array spread': [L, '[...x]'], 'array spread of an iterator': [LIKE, '[...x]'], 'array spread before a call': [L, '[...x,tick(),...x]'],
    'map spread before a call': [M, '[...x,...x,tick()]'], 'view spread before a call': [V, '[...x,...x,tick()]'],
    'set spread before a call': ['var x=hook(new Set([1]),"own");', '[...x,...x,tick()]'],
    'object spread': [O, '({...x})'], 'object spread before a call': [O, '({...x,c:tick(),...x})'], 'object spread of a list': [L, '({...x,c:tick()})'],
    'object spread of a view': [V, '({...x,c:tick(),...x})'],
    'object rest after a default': [O, own('var {q=tick(),...r}=x;return r')], 'object rest after a computed key': [O, own('var {[t]:q,...r}=x;return r')],
    'object rest after a getter': [O, own('var {a,...r}=x;return r')], 'object rest of a view': [V, own('var {q=tick(),...r}=x;return r')],
    'object rest of a list': [L, own('var {q=tick(),...r}=x;return r')], 'object rest of a text': ['', own('var {q=tick(),...r}=grown?LONG:"a";return r')],
    'object rest assigned': [O, own('var q,r;({q=tick(),...r}=x);return r')], 'object rest assigned to a member': [O, own('var q,o={};({q=tick(),...o.r}=x);return o')],
    'array rest after a default': [L, own('var [q,p=tick(),...r]=x;return r')], 'array rest of an iterator': [LIKE, own('var [q,...r]=x;return r')],
    'array rest assigned': [L, own('var q,r;([q,...r]=x);return r')],
    'call spread': ['var x=hook([1,2,3],"own");function ag(){return arguments}', 'ag(...x,tick())'],
    'string concat': [T, '"a"+t+t'], 'member concat': [T + 'var o={s:""};', own('var o={get s(){tick();return said("a")},set s(v){this.k=v}};o.s+=t;return o.k')],
    'computed member concat': [T, own('var o={};o[t]="a";o[t]+=t;return o')],
    template: [T, '`${t}${tick()}${t}`'], 'tagged template': [T + 'function tag(s,v){return [s,v]}', 'tag`a${t}b${tick()}`'],
    'computed key': [T, '({[t]:tick(),[t]:1})'], 'computed method name': [T, '({[t]:function(){}})'], 'computed class member': [T, '(class{[t](){}static [t](){}})'],
    'computed member write': [T, own('var a=[];a[{toString:function(){tick();return grown?"3000":"3"}}]=tick();return a')],
    'length write': [L, own('x.length={valueOf:function(){tick();return x.length}};return x.length')],
    'index write': [L, own('var a=x.slice();a[x.length+5]=tick();return a')],
    'for of': [LIKE, own('var n=[];for(var v of x)n[n.length]=v;return n')], 'for in': [O, own('var n=[];for(var k in x){tick();n[n.length]=k}return n')],
    'caught error naming a key': [T, own('try{null[t]}catch(e){return e}')],
    'class heritage': [T, own('class A{constructor(){this.v=[...WIDE.slice(0,x.length)]}}class B extends A{}return new B(tick())')].map((s, i) => (i === 0 ? L : s)),
};

const syntaxPrograms = () => Object.entries(SYNTAX).flatMap(([name, [setup, step]]) =>
    program('syntax ' + name, (setup.includes('var t=') || !/\bt\b/.test(step) ? '' : T) + setup, step));
const programs = () => [...functionPrograms(), ...syntaxPrograms()];

// change, when given, edits the harness text, to show that a fault would be reported.
async function measure(one, change) {
    const vm = createVM({ maxCpuTimeMs: 120000 });
    let bytes = null;
    const create = vm.isolateManager.createIsolate.bind(vm.isolateManager);
    vm.isolateManager.createIsolate = () => create(READING_HEAP_MB);
    if (change) {
        const manager = vm.isolateManager, compile = manager.compileScript.bind(manager);
        manager.compileScript = (isolate, source, cached) => (source.includes('var __amReady') ? compile(isolate, change(source)) : compile(isolate, source, cached));
    }
    const dispose = vm.isolateManager.dispose.bind(vm.isolateManager);
    vm.isolateManager.dispose = (isolate) => {
        if (isolate && !isolate.isDisposed) { const heap = isolate.getHeapStatisticsSync(); bytes = heap.used_heap_size + heap.externally_allocated_size; }
        dispose(isolate);
    };
    vm.beginBlock();
    try {
        const r = await execute(vm, one.code, { network: 'regtest', blockContext: { height: 0, timestamp: one.timestamp || 1900000000, hash: 'growth-hooks' } });
        return { name: one.name, error: r.error ? String(r.error).slice(0, 160) : null, gas: r.gasUsed, bytes, result: r.error ? null : r.returnValue };
    } finally { vm.endBlock(); }
}

module.exports = { programs, calls, measure, LIMIT };

function readAgain(name) {
    const args = ['--gc-global', RUN_SCRIPT, __filename, '0', '1', '^' + name.replace(/[^\w ]/g, '\\$&') + '$'];
    const text = execFileSync(process.execPath, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 24 });
    return JSON.parse(text.split('\n').filter((l) => l.startsWith('{"rows"')).pop()).rows[0];
}

if (require.main === module) (async () => {
    const [part, parts, filter] = process.argv.slice(2), rows = [];
    const mine = programs().filter((p) => !filter || new RegExp(filter).test(p.name)).filter((p, i) => i % Number(parts) === Number(part));
    for (const one of mine) rows.push(await measure(one));
    if (!process.execArgv.includes('--gc-global')) for (const [i, row] of rows.entries()) {
        if (row.bytes > LIMIT) rows[i] = readAgain(row.name);
    }
    process.stdout.write('\n' + JSON.stringify({ rows }) + '\n');
})().catch((error) => { process.stderr.write(error.stack + '\n'); process.exitCode = 1; });
