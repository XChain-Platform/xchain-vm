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
 * Records which natives the armed harness hands an object a contract made
 *
 * A prelude runs in the new isolate, ahead of the sandbox and the harness, and replaces
 * each built-in with a proxy of itself, so every native the harness captures reports its receiver and its
 * arguments. The contract marks each object it makes; a native that receives a marked
 * object, or one of the listed natives that receives a list holding one, is recorded
 * under the price table path the contract was calling.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { createVM, execute } = require('../../../fuzz/helpers/harness.js');
const { functionExpression, callIn } = require('./sweep_rows.js');
const { EXERCISES, setupFor } = require('./sweep_exercises.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'native-spy' };

// Natives that copy or print what the entries of a list hold.
const DEEP = ['Array.prototype.join', 'Array.prototype.flat', 'Array.prototype.concat', 'JSON.stringify', 'Object.fromEntries',
    'Array.from', 'Map', 'Set', 'WeakMap', 'WeakSet', 'AggregateError'];

const PRELUDE = `(function() {
    var P = Proxy, R = Reflect.apply, C = Reflect.construct, gd = Object.getOwnPropertyDescriptor, dp = Object.defineProperty;
    var names = Object.getOwnPropertyNames, syms = Object.getOwnPropertySymbols, isA = Array.isArray, S = String;
    var W = WeakSet, wh = W.prototype.has, wa = W.prototype.add, marks = new W(), seen = new WeakMap(), wg = WeakMap.prototype.get, ws = WeakMap.prototype.set;
    var labels = [], hits = { __proto__: null }, on = false, deep = ${JSON.stringify(DEEP)};
    var isObj = function(v) { return v !== null && (typeof v === 'object' || typeof v === 'function'); };
    var marked = function(v) { return isObj(v) && R(wh, marks, [v]); };
    var note = function(name, self, args) {
        if (!on) return;
        on = false;
        var i, d, look = false;
        for (i = 0; i < deep.length; i++) if (deep[i] === name) look = true;
        for (i = -1; i < args.length; i++) {
            var v = i < 0 ? self : args[i], hit = false;
            if (marked(v)) hit = true;
            else if (look && isA(v)) for (var j = 0; j < v.length && j < 8; j++) { d = gd(v, j); if (d && marked(d.value)) hit = true; }
            // An array method on something that is not an array is marked apart.
            if (hit) hits[name + (i >= 0 ? '' : name.slice(0, 16) === 'Array.prototype.' && !isA(v) ? ' object' : ' this')] = 1;
        }
        on = true;
    };
    var wrap = function(name, f) {
        var p = R(wg, seen, [f]);
        if (p) return p;
        p = new P(f, {
            apply: function(t, self, args) { note(name, self, args); return R(t, self, args); },
            construct: function(t, args, nt) { note(name, undefined, args); return C(t, args, nt === p ? t : nt); },
        });
        R(ws, seen, [f, p]);
        labels[labels.length] = name;
        return p;
    };
    var each = function(name, holder, skip) {
        var keys = names(holder), more = syms(holder), i;
        for (i = 0; i < more.length; i++) keys[keys.length] = more[i];
        for (i = 0; i < keys.length; i++) {
            var k = keys[i], d = gd(holder, k), label = name + (typeof k === 'symbol' ? '[' + S(k).slice(7, -1) + ']' : '.' + k);
            if (!d || !d.configurable || k === 'constructor' || k === 'prototype' || (skip && skip.indexOf(k) >= 0)) continue;
            if (typeof d.value === 'function') d.value = wrap(label, d.value);
            else if (typeof d.get === 'function') d.get = wrap('get ' + label, d.get);
            else continue;
            dp(holder, k, d);
        }
    };
    var TA = Object.getPrototypeOf(Uint8Array), ctors = ['Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'Map', 'Set', 'WeakMap', 'WeakSet',
        'ArrayBuffer', 'DataView', 'AggregateError', 'Uint8Array', 'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array', 'Uint8ClampedArray'];
    each('Iterator.prototype', Iterator.prototype); each('TypedArray', TA); each('TypedArray.prototype', TA.prototype);
    each('JSON', JSON); each('Reflect', Reflect, ['apply', 'construct']); each('Function.prototype', Object.getPrototypeOf(each), ['apply', 'call']);
    ctors.forEach(function(n) {
        var f = globalThis[n], d = gd(globalThis, n), c = gd(f.prototype, 'constructor');
        each(n + '.prototype', f.prototype, ['__proto__']);
        each(n, f);
        d.value = wrap(n, f); dp(globalThis, n, d);
        if (n !== 'Object' && c && c.configurable) { c.value = d.value; dp(f.prototype, 'constructor', c); }
    });
    ['decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape'].forEach(function(n) {
        var d = gd(globalThis, n); d.value = wrap(n, d.value); dp(globalThis, n, d);
    });
    var wrapped = labels.join('|');
    dp(globalThis, 'spyNames', { value: function() { return wrapped; } });
    var mark = function(v, depth) {
        if (!isObj(v) || marked(v)) return v;
        R(wa, marks, [v]);
        if (depth > 0) { var k = names(v); for (var i = 0; i < k.length && i < 8; i++) { var d = gd(v, k[i]); if (d && isObj(d.value)) mark(d.value, depth - 1); } }
        return v;
    };
    dp(globalThis, 'spyMark', { value: function(v) { var was = on; on = false; mark(v, 2); on = was; return v; } });
    dp(globalThis, 'spyOn', { value: function() { hits = { __proto__: null }; on = true; } });
    dp(globalThis, 'spyOff', { value: function() { on = false; return names(hits).join('|'); } });
})();
`;

// Other shapes of the same call: what a contract can stand in for the receiver or argument.
const LIKE = '{length:2,0:{p:1},1:{q:2}}', GETTER = '({get length(){return 2},get 0(){return {p:1}},1:{q:2}})';
const TEXT = '({toString:function(){return "ab"}})', NUMBER = '({valueOf:function(){return 1}})';
const ITERABLE = '({[Symbol.iterator]:function(){var n=0;return {next:function(){return n++<2?{done:false,value:["k"+n,{p:n}]}:{done:true}}}}})';

// Where the first argument of a list of arguments ends.
function firstCut(args) {
    let depth = 0;
    for (let i = 0; i < args.length; i++) {
        if ('([{'.includes(args[i])) depth++;
        if (')]}'.includes(args[i])) depth--;
        if (args[i] === ',' && depth === 0) return i;
    }
    return args.length;
}

// The [receiver, args] pairs a path is called with.
function shapes(path) {
    const { small, large } = EXERCISES.get(path), out = [small];
    if (large) out.push(large);
    const [self, args] = small, rest = args.slice(firstCut(args));
    if (self !== 'none' && self !== 'new') for (const other of [LIKE, GETTER, TEXT, '[{p:1},[2,{q:1}]]']) out.push([other, args]);
    if (args) for (const other of [LIKE, GETTER, TEXT, NUMBER, ITERABLE, '[["k",{p:1}],["l",{q:1}]]', '{a:{p:1},b:[1]}']) out.push([self, other + rest]);
    return out;
}

const MARKED = /^[[{(]|^[a-z]\w*$/i;
function markedCall(path, [self, args]) {
    // Only a single argument, or the first of several, is marked: the rest are the exercise's own.
    const mark = (text) => (MARKED.test(text) && text !== 'none' && text !== 'new' && text !== 'null' ? 'spyMark(' + text + ')' : text);
    const cut = firstCut(args), form = self === 'new' ? 'direct' : 'call';
    const pair = [mark(self), (args ? mark(args.slice(0, cut)) : '') + args.slice(cut)];
    return callIn(form, path, pair).replace(/#/g, '7');
}

// The names of the natives that report.
async function wrappedNatives() {
    const vm = createVM({ maxCpuTimeMs: 60000 }), manager = vm.isolateManager, create = manager.createIsolate.bind(manager);
    manager.createIsolate = (limit) => { const env = create(limit); env.context.evalSync(PRELUDE); return env; };
    vm.beginBlock();
    try {
        const r = await execute(vm, 'module.exports=function(){return spyNames()};', { network: 'regtest', blockContext: BLOCK });
        if (r.error) throw new Error(r.error);
        return JSON.parse(r.returnValue).split('|');
    } finally { vm.endBlock(); }
}

// Runs each path in one sandbox and returns [[path, native], ...] for what was recorded.
async function spy(paths, change) {
    const vm = createVM({ maxCpuTimeMs: 120000, gasCeiling: 1000000000 }), found = [];
    const manager = vm.isolateManager, compile = manager.compileScript.bind(manager), create = manager.createIsolate.bind(manager);
    manager.createIsolate = (limit) => { const env = create(limit); env.context.evalSync(PRELUDE); return env; };
    manager.compileScript = (isolate, source, cached) => (change && source.includes('var __amReady')
        ? compile(isolate, change(source)) : compile(isolate, source, cached));
    vm.beginBlock();
    try {
        for (const path of paths) {
            for (const shape of shapes(path)) {
                const call = markedCall(path, shape), pre = 'var f=' + functionExpression(path) + ';';
                const args = 'spyOn();try{' + call.replace(/^f\.call\(/, 'spyRun(f,') + '}catch(e){}return spyOff();';
                const body = setupFor(pre + call) + pre + 'var spyRun=function(f,s){var a=[];for(var i=2;i<arguments.length;i++)a[i-2]=arguments[i];return f.apply(s,a)};' + args;
                const r = await execute(vm, 'module.exports=function(){' + body + '};', { network: 'regtest', blockContext: BLOCK });
                if (r.error) { found.push([path, 'did not run: ' + r.error]); continue; }
                for (const native of JSON.parse(r.returnValue).split('|')) if (native) found.push([path, native, call]);
            }
        }
    } finally { vm.endBlock(); }
    return found;
}

module.exports = { spy, wrappedNatives, PRELUDE };

// usage: node native_spy.js <part> <parts>; prints what every part-th path recorded.
if (require.main === module) {
    const { PRICE_TABLE } = require('../../../../src/index/armed_harness/allocation_surface/price_table.js');
    const [part, parts] = process.argv.slice(2).map(Number);
    spy([...PRICE_TABLE.keys()].filter((path, i) => i % parts === part)).then((rows) => {
        process.stdout.write('\n' + JSON.stringify({ rows }) + '\n');
    }).catch((e) => { process.stderr.write(e.stack + '\n'); process.exitCode = 1; });
}
