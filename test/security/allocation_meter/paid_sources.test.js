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
 * XChain VM: what a contract sees of a source the allocation meter pays for
 *
 * A source a contract can shape is handed to the native behind a stand-in that
 * charges each item (allocation_surface/paid_sources.js). The contract must see
 * what the native alone would show it: the same values, the same calls in the
 * same order with the same receiver, the same close and the same error. Each
 * program here logs all of that and must answer alike with the meter armed and
 * not. The prices are then read off the gas an armed run used.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { ALLOCATION_SLOT_GAS: SLOT } = require('../../../src/metering/allocation_costs.js');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');

const BLOCK = { height: 1000000, timestamp: 1900000000, hash: 'paid-sources' };
// it(n) logs every step an iterator over n items takes; its done and value are getters.
const LOG = 'var L=[];function log(x){L.push(x);return x}function T(x){return Object.prototype.toString.call(x)}' +
    'function it(n,item){var o={get [Symbol.iterator](){log("get iter");return function(){log("open "+(this===o));var i=0,s={' +
    'get next(){log("get next");return function(){log("next "+(this===s)+arguments.length);i++;return {get done(){log("done");return i>n},get value(){log("value");return item?item(i):i}}}},' +
    'get return(){log("get return");return function(){log("close "+(this===s));return {}}}};return s}}};return o}' +
    'function data(n,item){var o={[Symbol.iterator]:function(){log("open "+(this===o));var i=0,s={next:function(){log("next "+(this===s));i++;return {done:i>n,value:item?item(i):i}},' +
    'return:function(){log("close "+(this===s));return {}}};return s}};return o}function pair(i){return ["k"+i,i]}function bad(i){return i===2?5:["k"+i,i]}' +
    'function boom(v,i){log("cb "+v+i);if(v===2)throw new Error("stop");return v}var out;';
const DRAINS = ['Array.from(SRC(3))', 'Array.from(SRC(3),function(v,i){return log(v*2+i)})', 'Array.from(SRC(3),boom)',
    'Array.from.call(function(){this.mark=1},SRC(2))', 'new Uint8Array(SRC(3))', 'Uint8Array.from(SRC(3))', 'Uint8Array.from(SRC(3),boom)',
    'Object.fromEntries(SRC(3,pair))', 'Object.fromEntries(SRC(3,bad))', 'new AggregateError(SRC(3),"m").errors', 'new Set(SRC(3))', 'new Map(SRC(3,pair))',
    'new Map(SRC(3,bad))', 'Object.groupBy(SRC(3),function(v,i){return log("g"+v%2+i%2)})', 'Map.groupBy(SRC(3),boom)', '[...SRC(3)]', '[0,...SRC(2),4]'];
// The native input rule refuses an accessor for the iterator method on these; that is not this meter's.
const NO_GETTER = /^(Array\.from|new Uint8Array|new Set|new Map)/;
const OTHER = ['Array.from({length:2,0:"a",1:"b"})', 'Array.from(Object.create({length:2,0:"a",1:"b"}))', 'Array.from({length:"3"},String)', 'Array.from(5)', 'Array.from("a\\ud83d\\ude00b")',
    'Array.from(new String("ab"))', 'Array.from(new Map([[1,2]]).entries())', 'Array.from([1,2,3].values().map(function(x){return x*2}))', 'Array.from({[Symbol.iterator]:null,length:1,0:7})',
    'Array.from({[Symbol.iterator]:5})', 'Array.from({[Symbol.iterator]:function(){return 5}})', 'Array.from(null)', 'Array.from({[Symbol.iterator]:function(){return {next:5}}})',
    'Array.from({[Symbol.iterator]:function(){return {next:function(){return 5}}}})', 'Object.fromEntries(5)', 'Object.fromEntries()', 'Object.fromEntries(new Map([["a",1],["7",2]]))',
    'Object.fromEntries([["b",1],[3,4]].values())', 'new AggregateError([1,2],"m").errors', 'new AggregateError(new Set([4]),"m").errors', 'new AggregateError(5)', 'new AggregateError()',
    'Object.groupBy("aba",function(c){return c})', 'Object.groupBy(null,function(){})', 'Object.groupBy([1],5)', 'Uint8Array.from({length:2,0:5,1:"6"})',
    'Uint8Array.from({get length(){log("len");return 2},0:5,1:6},function(v,i){return log(v+i)})', 'Uint8Array.from([1,2],function(v){return this.k+v},{k:3})', 'Uint8Array.from("12")', 'Uint8Array.from(5)', 'Uint8Array.from()',
    'Iterator.prototype.toArray.call({i:0,next:function(){log("n"+(this.i));return {done:this.i++>1,value:this.i}}})', 'Iterator.prototype.toArray.call({next:5})', 'Iterator.prototype.toArray.call(5)',
    'new Uint8Array(new Map([[1,2]]).keys())', 'new Uint8Array({length:3,1:9})', 'new Set("aab")', 'new Uint8Array([1,2,300])'];
// Callback walks long enough for the paid step, and short ones.
const WALKS = ['find', 'findIndex', 'findLast', 'findLastIndex'].flatMap((m) => ['Array(300).fill(1)', '[1,2,3]', '{length:300,7:2}'].map((r) =>
    'Array.prototype.' + m + '.call(' + r + ',function(v,i,o){"use strict";log([arguments.length,typeof this,typeof o]);return i===2},"t")'))
    .concat(['every', 'some', 'forEach', 'findLast', 'reduce', 'reduceRight'].map((m) => 'new Uint8Array(300).' + m + '(function(a,b,c,d){log([a,b,typeof c,arguments.length]);return ' +
        (m === 'every' ? 'b<4' : 'b===4') + '},' + (/^red/.test(m) ? '1' : '"t"') + ')'), ['new Uint8Array(300).find(5)', 'Array.prototype.find.call(null,String)', '[3,1].find(Boolean)']);
const LISTS = ['var s="";for(var k in new String("abc"))s+=k;out=s', 'out=Object.keys(new String("ab"))', 'out=Object.entries(new Uint8Array([4,5]))', 'out=Object.getOwnPropertyNames(new String("ab"))',
    'out=Object.assign(new String("ab"),{x:1}).x', 'out=Object.assign({},"ab",new Uint8Array([7]),new String("xyz"))', 'out={...new String("ab"),...new Uint8Array([3])}', 'out={...new String("ab"),m(){}}.m.name',
    'out=JSON.stringify([new Uint8Array(3),{a:new String("ab")}])', 'out=Object.isExtensible(Object.freeze(new String("ab")))', 'out=[{__proto__:[1,2],length:1,0:"z"}].join()',
    'var c=Object.create(["p","q"]);c.own=1;var s="";for(var k in c)s+=k;out=s', 'out=Array.prototype.join.call({__proto__:new String("ab"),length:2})', 'out=Array.prototype.flat.call({__proto__:{0:[1]},length:1})'];
const HTML = 'big blink bold fixed italics small strike sub sup'.split(' ').flatMap((m) => ['"x".' + m + '({toString:function(){log("read");return "q"}})', '"x".' + m + '(Symbol("s"))'])
    .concat('anchor fontcolor fontsize link'.split(' ').map((m) => '"x".' + m + '({toString:function(){log("read");return "a\\"b"}})'));

const SHOW = 'function d(v){if(v===null||typeof v!=="object")return typeof v+String(v);if(v instanceof Set||v instanceof Map)return T(v)+JSON.stringify([...v]);' +
    'return T(v)+JSON.stringify(v)+Object.keys(v)}';

async function answer(body, network, gasCeiling) {
    const vm = createVM({ maxCpuTimeMs: 30000, gasCeiling: gasCeiling || 5000000, maxMemory: 64 });
    vm.beginBlock();
    try { return await execute(vm, 'module.exports=function(){' + LOG + SHOW + body + '};', { network, blockContext: BLOCK }); }
    finally { vm.endBlock(); }
}

// The object rendered inside an engine message differs under the meter (see the VM docs),
// and what a value is not (iterable, a function, an object) is said in the harness's words.
const plain = (text) => String(text).replace(/\[object \w+\]|#<\w+>/g, 'OBJ')
    .replace(/TypeError: [^|"]*(?:is not iterable|is not a function|be a function|called on non-object)[^|"]*/g, 'TypeError: wrong kind');

async function assertSame(programs) {
    const changed = [];
    for (const program of programs) {
        const body = 'try{' + (/^(var|out)/.test(program) ? program : 'out=' + program) + ';log(d(out))}catch(e){log(e.name+": "+e.message)}return L.join("|").slice(0,20000)';
        const off = await answer(body, 'mainnet'), on = await answer(body, 'regtest');
        if (off.error || on.error || plain(off.returnValue) !== plain(on.returnValue)) changed.push([program, off.error || off.returnValue, on.error || on.returnValue]);
    }
    assert.deepStrictEqual(changed, []);
}

// Gas an expression adds to an armed run.
async function price(setup, expression) {
    const [base, run] = [await answer(setup + 'return 1', 'regtest'), await answer(setup + expression + ';return 1', 'regtest')];
    assert.strictEqual(base.error, null); assert.strictEqual(run.error, null, expression + ': ' + run.error);
    return run.gasUsed - base.gasUsed;
}

describe('allocation meter: sources a contract supplies', function () {
    this.timeout(120000);

    it('drains a contract iterator with the same values, calls, order and close', () => assertSame(DRAINS.map((p) => p.replace(/SRC/g, 'data'))));
    it('reads an accessor for the iterator method, next, done, value and return as the native does', () =>
        assertSame(DRAINS.filter((p) => !NO_GETTER.test(p)).map((p) => p.replace(/SRC/g, 'it'))));
    it('gives the same result and error for every other kind of source', () => assertSame(OTHER));
    it('passes a walk callback the same arguments and receiver', () => assertSame(WALKS));
    it('lists the keys of strings, views and prototypes the same', () => assertSame(LISTS));
    it('reads an argument only in the HTML methods that use one', () => assertSame(HTML));

    it('charges n items n times whatever kind of iterator yields them', async function () {
        const iter = 'function src(n){var i=0,r={done:false,value:1};return {[Symbol.iterator]:function(){return {next:function(){r.done=i++>=n;return r}}}}}';
        for (const [call, per] of [['Array.from(src(N))', SLOT], ['Object.groupBy(src(N),Math.abs)', 2 * SLOT], ['new AggregateError(src(N))', SLOT]]) {
            const step = await price(iter, 'for(var x of src(400));') / 400;
            const one = await price(iter, call.replace('N', '100')), two = await price(iter, call.replace('N', '300'));
            assert.ok((two - one) / 200 >= per, call + ' ' + (two - one) / 200 + ' ' + step);
        }
    });

    it('charges a length found on a prototype as it charges an own one', async function () {
        for (const call of ['Array.prototype.slice.call(o)', 'Array.prototype.fill.call(o,1)', 'Array.from(o)', 'Array.prototype.map.call(o,Number)',
            'Array.prototype.toSorted.call(o)', 'Array.prototype.splice.call(o,0)', '[].concat(o)']) {
            const own = await price('var o={length:3000,[Symbol.isConcatSpreadable]:true};', call);
            const inherited = await price('var o=Object.create({length:3000,[Symbol.isConcatSpreadable]:true});', call);
            assert.ok(own >= 3000 * SLOT, call + ' ' + own);
            assert.ok(Math.abs(own - inherited) < 100, call + ' ' + own + ' ' + inherited);
        }
    });

    it('charges a native callback a gas a step and a contract callback nothing more', async function () {
        const free = 'var v=new Uint8Array(5000),f=Iterator.prototype[Symbol.iterator];function mine(){}';
        assert.ok(await price(free, 'v.forEach(f)') >= 5000);
        assert.ok(await price(free, 'Array.prototype.find.call({length:5000},f)') >= 5000);
        const each = await price(free, 'for(var i=0;i<5000;i++)mine()'), walk = await price(free, 'v.forEach(mine)');
        assert.ok(walk < each, walk + ' ' + each);
    });
});
