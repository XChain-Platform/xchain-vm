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
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const select = require('../../../src/index/armed_harness/select.js');
const allocationRule = require('../../../src/index/armed_harness/allocation_meter.js');
const { strictPass } = require('../../../src/index/armed_harness/allocation_surface/strict_pass.js');
const stringifyReentry = require('../../../src/index/armed_harness/json_stringify_reentry.js');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');
const costs = require('../../../src/metering/allocation_costs.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'allocation-output' };
const SLOT = costs.ALLOCATION_SLOT_GAS;

async function run(body, network) {
    const vm = createVM({ maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try { return await execute(vm, 'module.exports=function(){' + body + '};', { network, blockContext: BLOCK }); }
    finally { vm.endBlock(); }
}

// Each builder is handed inputs whose result passes the engine's string length
// limit. Charged before the native, the call ends out_of_gas; charged after, the
// native throws a RangeError the contract catches and the call succeeds.
const LONG = 'var big="x".repeat(600000),refs=Array(1000).fill(big),as="a".repeat(1000);';
const BUILDERS = {
    join: 'refs.join("")',
    template: '`${refs}`',
    separator: 'Array(1000).fill(1).join(big)',
    typedJoin: 'new Uint8Array(1000).join(big)',
    stringify: 'JSON.stringify(refs)',
    replaceAll: 'as.replaceAll("a",big)',
    replaceAllCallback: 'as.replaceAll("a",function(){return big})',
    replace: '(big+"a").replace("a","$`".repeat(1000))',
    numberPattern: '"1".repeat(1000).replaceAll(1,big)',
    objectPattern: 'as.replaceAll({toString:function(){return "a"}},big)',
    stringConcat: '"".concat.apply("",Array(1000).fill({toString:function(){return big}}))',
};

// Contract code whose result must not depend on the activation: element getters,
// a prototype index, a depth or space with a valueOf, cycles of toString, escapes.
const SEMANTICS = [
    'var a=[1];a.__defineGetter__(1,function(){log.push("g");return [5,[6]]});return a.flat(2)',
    'var a=[1,[2,[3]]];return a.flat({valueOf:function(){log.push("d");a.push([9]);return 1}})',
    'return Array.prototype.flat.call({__proto__:{0:[7,8]},length:1})',
    'return [1,2].flatMap(function(x,i,s){log.push(i+":"+s.length);return [x,[x]]})',
    'return [1].flatMap(function(){"use strict";return typeof this},5)',
    'return [{toString:function(){log.push("e");return "A"}},[1,[2]],null].join({toString:function(){log.push("s");return "+"}})',
    'return Array.prototype.join.call("abc","-")+new Uint8Array([1,2]).join({toString:function(){log.push("t");return "/"}})',
    'return JSON.stringify({a:["x\\n\\u0001\\ud800",-0,1e21],b:{c:undefined}},null,new Number(3))',
    'return JSON.stringify({toJSON:function(){log.push("j");return [1]}},null,"\\t\\t")',
    'return "aXbXc".replaceAll("X","<$&|$`|$\'|$$|$1>")+"aXa".replaceAll("X",{toString:function(){log.push("r");return "R"}})',
    'return "aXbXc".replaceAll("X",function(m,p,s){log.push(m+p+s);return {toString:function(){return "Q"+p}}})',
    'return "aXbXc".replace("X","<$&|$`|$\'|$$>")+"abc".replace("","-")+"aXa".replace("Y","z")+"aXa".replace("X",function(m,p){log.push(p);return 7})',
    'var m;class M extends Array{static get [Symbol.species](){log.push("s");m[0]=[5,6];return Array}}m=M.from([0,[1]]);return m.flat()',
    'class N extends Array{constructor(n){log.push("c"+n);super(n)}}var n=N.from([[1],2]);log.length=0;var r=n.flat();return [r.length,r instanceof N]',
    'var o={length:2,0:1,1:[2]};o[Symbol.isConcatSpreadable]=true;return [0].concat(o,[3],4)',
    'var i=[0],o=[i,0];i.__defineGetter__(0,function(){log.push("g");o[1]=[8,9];return 1});return o.flat()',
    'return ["a1a".replaceAll(1,"x"),"anulla".replace(null,"-"),"aXa".replaceAll({toString:function(){log.push("p");return "X"}},function(){log.push("r");return "y"})]',
    'return "a".concat({toString:function(){log.push("1");return "b"}},2,null,{toString:function(){log.push("3");return "c"}})',
];

describe('allocation meter output builders', function () {
    this.timeout(180000);

    it('derives the output charges into the armed harness, beside the re-entrant stringify rule too', function () {
        const bit = 1 << select.RULES.indexOf(allocationRule);
        const both = bit | (1 << select.RULES.indexOf(stringifyReentry));
        const alone = select.harnessSourceFor(bit);
        for (const text of ['__amFlatSlots(Array.prototype.flat)', '__amJoinParts(Array.prototype.join)',
            '__amTaJoinParts(__TAProto.join)', 'var __jstr = __amStringifyNative(JSON.stringify);',
            "['map', 'filter', 'flatMap'].forEach(function(m) { __amSlotFirst(Array.prototype, m); });", "['slice', 'substring', 'substr', 'padStart', 'padEnd'].forEach(__amTextFirst);"])
            assert.ok(alone.includes(text), text);
        const paired = select.harnessSourceFor(both);
        assert.ok(paired.includes('var __rsfNativeStringify = __amStringifyNative(JSON.stringify);'));
        // Beside the strict pass, the wrappers a contract can print keep their text.
        const reentrant = (src) => src.slice(src.indexOf('    function __rsfStringifyReentrant('),
            src.indexOf('    // ----- end re-entrant JSON.stringify -----'));
        assert.strictEqual(reentrant(paired), strictPass(reentrant(select.harnessSourceFor(both & ~bit))));
        assert.ok(!select.harnessSourceFor(0).includes('__amStringify'));
    });

    it('charges every output builder before the native builds its result', async function () {
        const setup = await run(LONG + 'return 1', 'regtest');
        assert.strictEqual(setup.success, true, setup.error);
        for (const [name, expr] of Object.entries(BUILDERS)) {
            const body = LONG + 'try{return (' + expr + ').length}catch(e){return "caught "+e.message}';
            const on = await run(body, 'regtest');
            assert.strictEqual(on.success, false, name);
            assert.ok(/^out_of_gas/.test(on.error), name + ': ' + on.error);
        }
    });

    it('lets every output builder run past the charge without the activation', async function () {
        for (const [name, expr] of Object.entries(BUILDERS)) {
            const body = LONG + 'try{return (' + expr + ').length}catch(e){return "caught "+e.message}';
            const off = await run(body, 'mainnet');
            assert.strictEqual(off.success, true, name + ': ' + off.error);
            assert.strictEqual(JSON.parse(off.returnValue), 'caught Invalid string length', name);
        }
    });
});

describe('allocation meter output builders', function () {
    this.timeout(180000);

    it('prices flat and flatMap per copied slot', async function () {
        const base = 'var b=Array(500).fill(1),n=[b,b];';
        const calls = { flat: 'n.flat();', flatMap: 'n.flatMap(function(x){return x});' };
        for (const network of ['regtest', 'mainnet']) {
            const none = await run(base + 'return 1', network);
            for (const [name, call] of Object.entries(calls)) {
                const used = await run(base + call + 'return 1', network);
                assert.strictEqual(used.success, true, used.error);
                const extra = used.gasUsed - none.gasUsed;
                if (network === 'regtest') assert.ok(extra >= 1000 * SLOT, name + ' ' + extra);
                else assert.ok(extra < 1000 * SLOT, name + ' unarmed ' + extra);
            }
        }
    });

    it('returns the same values and runs contract code in the same order with or without the activation', async function () {
        for (const src of SEMANTICS) {
            const body = 'var log=[];var r;try{r=' + '(function(){' + src + '})()' +
                '}catch(e){r="ERR "+e.message}return JSON.stringify(r)+" "+log.join(",")';
            const [on, off] = await Promise.all([run(body, 'regtest'), run(body, 'mainnet')]);
            assert.strictEqual(on.success, true, src + ': ' + on.error);
            assert.strictEqual(off.success, true, src + ': ' + off.error);
            assert.strictEqual(on.returnValue, off.returnValue, src);
        }
    });
});
