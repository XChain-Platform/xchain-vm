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
const { meterCode } = require('../../../src/metering.js');
const { HARNESS_SOURCE } = require('../../../src/index/runtime/harness_source.js');
const select = require('../../../src/index/armed_harness/select.js');
const allocationRule = require('../../../src/index/armed_harness/allocation_meter.js');
const { strictPass } = require('../../../src/index/armed_harness/allocation_surface/strict_pass.js');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');
const costs = require('../../../src/metering/allocation_costs.js');
const acorn = require('acorn');
const { findUnsupported, ALLOCATION_SYNTAX_REFUSAL } = require('../../../src/metering/allocation_syntax.js');
const { CONTRACT_ECMA_VERSION } = require('../../../src/metering/reserved_identifiers.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'allocation-runtime' };
const SLOT = costs.ALLOCATION_SLOT_GAS;

async function run(body, network) {
    const vm = createVM({ maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try { return await execute(vm, 'module.exports=function(){' + body + '};', { network, blockContext: BLOCK }); }
    finally { vm.endBlock(); }
}

// A body the allocation meter's closed syntax table refuses ends armed on its one stable
// error; unarmed it runs as before.
const REFUSED_ERROR = 'error: banned syntax: ' + ALLOCATION_SYNTAX_REFUSAL;
function refusedForm(body) {
    return findUnsupported(acorn.parse('module.exports=function(){' + body + '};',
        { ecmaVersion: CONTRACT_ECMA_VERSION, sourceType: 'script' })) !== null;
}

async function both(body) {
    const [on, off] = await Promise.all([run(body, 'regtest'), run(body, 'mainnet')]);
    assert.strictEqual(on.success, true, on.error);
    assert.strictEqual(off.success, true, off.error);
    on.result = JSON.parse(on.returnValue);
    off.result = JSON.parse(off.returnValue);
    return { on, off, extra: on.gasUsed - off.gasUsed };
}

describe('allocation meter run-time charges', function () {
    this.timeout(120000);

    it('routes index, length, spread and fn.arguments sites through __gas only when armed', function () {
        const source = 'var o={},b=[],k=3;b[k]=1;o.x.y[k]=2;b.length=9;o.x.length=4;' +
            'var c=[...b],d={...o};f(...b);function g(){return g.arguments}';
        const off = meterCode(source, { meterAllocations: false });
        assert.strictEqual(off, meterCode(source));
        for (const op of ['t', 'T', 'tk', 's', 'r', 'o', 'O', 'c', 'q', 'k', 'g', 'f', 'a'])
            assert.ok(!off.includes(`__gas("${op}"`), op);
        const on = meterCode(source, { meterAllocations: true });
        assert.ok(on.includes('__gas("t", b, k)[__gas("tk")] = 1'), on);
        assert.ok(on.includes('__gas("t", o.x.y, k)[__gas("tk")] = 2'), on);
        assert.ok(on.includes('__gas("t", b, "length")[__gas("tk")] = 9'), on);
        assert.ok(on.includes('__gas("t", o.x, "length")[__gas("tk")] = 4'), on);
        const strict = meterCode('"use strict";' + source, { meterAllocations: true });
        assert.ok(strict.includes('__gas("T", b, k)[__gas("tk")] = 1'), strict);
        assert.ok(on.includes('__gas("s", b)') && on.includes('__gas("O", o)'), on);
        assert.ok(on.includes('__gas("a", g)'), on);
    });

    it('derives the allocation rule into every armed mask and leaves the unarmed harness alone', function () {
        const bit = 1 << select.RULES.indexOf(allocationRule);
        assert.ok(bit > 0);
        assert.strictEqual(select.harnessSourceFor(0), HARNESS_SOURCE);
        assert.ok(!HARNESS_SOURCE.includes('__amOp'));
        assert.ok(select.harnessSourceFor(bit).includes('function __amOp(op, a, b)'));
        const opts = { network: 'regtest', blockContext: BLOCK };
        assert.ok((select.executionHarnessMask(opts, 'BTC', 0) & bit) !== 0);
        const live = { network: 'mainnet', blockContext: BLOCK };
        assert.strictEqual(select.executionHarnessMask(live, 'BTC', 982199) & bit, 0);
        assert.ok((select.executionHarnessMask(live, 'BTC', 982200) & bit) !== 0);
        const lines = (s) => s.split('\n').length;
        assert.strictEqual(lines(select.harnessSourceFor(bit).replace(strictPass(allocationRule.HELPERS), '')), lines(HARNESS_SOURCE));
    });

    it('charges Array(n) in every call form before the native allocates', async function () {
        for (const form of ['Array(16000)', 'new Array(16000)', 'A(16000)', 'new A(16000)',
            'Array.call(null,16000)', 'Array.apply(null,[16000])', 'new o.A(16000)', 'Array.bind(null,16000)()']) {
            const r = await both('var A=Array,o={A:Array};var x=' + form + ';return x.length;');
            assert.strictEqual(r.on.result, 16000);
            assert.ok(r.extra >= 16000 * SLOT, form + ' ' + r.extra);
        }
    });

    it('keeps Array identity, statics and subclassing under the wrapper', async function () {
        const body = 'class B extends Array{} var b=new B(3);var c=Array.from([1,2,3],function(x){return x*2});' +
            'return [b instanceof B, b instanceof Array, Array.isArray(b), b.length, [] instanceof Array,' +
            'Array.of(1,2).length, c.join(), Array.from({length:2}).length, Array.from(new Set([1,2])).length,' +
            'typeof Array.from, Array.name, Array.length].join("|");';
        const r = await both(body);
        assert.strictEqual(r.on.result, r.off.result);
        assert.strictEqual(r.on.result, 'true|true|true|3|true|2|2,4,6|2|2|function|Array|1');
    });
});

describe('allocation meter run-time charges', function () {
    this.timeout(120000);

    it('charges index writes past the length and .length growth from the gap', async function () {
        const gas = async (body) => (await both(body)).on.gasUsed;
        const grow = await both('var b=[];b[1000]=1;return b.length;');
        assert.strictEqual(grow.on.result, 1001);
        assert.ok(grow.on.gasUsed - await gas('var b=[];b[0]=1;return b.length;') >= 1000 * SLOT);
        assert.strictEqual(await gas('var b=[1,2,3];b[2]=1;return 1;'), await gas('var b=[1,2,3];b[0]=1;return 1;'));
        const length = await gas('var b=[];b.length=5000;return b.length;');
        assert.ok(length - await gas('var b=[];b.length=0;return b.length;') >= 5000 * SLOT);
        // A plain object pays one slot per index above the highest it already holds.
        const dense = await gas('var o={};for(var i=0;i<50;i++)o[i]=i;return 1;');
        const named = await gas('var o={};for(var i=0;i<50;i++)o["k"]=i;return 1;');
        assert.ok(dense - named <= 50 * SLOT + 4 * SLOT, String(dense - named));
        const gap = await gas('var o={};o[1000]=1;return 1;');
        assert.ok(gap - await gas('var o={};o[0]=1;return 1;') >= 1000 * SLOT);
    });

    it('evaluates a complex receiver once and keeps write results', async function () {
        const body = 'var hits=0,store=[];var o={get x(){hits++;return store;}};' +
            'var r1=(o.x[2]=7);var r2=(o.x.length=4);o.x[3]+=1;' +
            'return [hits,r1,r2,store.length,store[2],String(store[3])].join("|");';
        const r = await both(body);
        assert.strictEqual(r.on.result, r.off.result);
    });

    it('keeps strict writes, callees, pattern targets and optional chains unchanged', async function () {
        for (const body of [
            "'use strict';var h={x:Object.freeze([1])};try{h.x[0]=2;return 'wrote'}catch(e){return 'threw'}",
            "'use strict';var h={x:Object.freeze([1])};try{h.x.length=0;return 'wrote'}catch(e){return 'threw'}",
            'var o={arguments:function(){return this===o}};return o.arguments(1);',
            'var o={};[o.arguments]=[5];({a:o.b}={a:6});return o.arguments+o.b;',
            'var o=null;return String(o?.x.arguments);',
        ]) {
            if (refusedForm(body)) {
                const [on, off] = await Promise.all([run(body, 'regtest'), run(body, 'mainnet')]);
                assert.strictEqual(on.error, REFUSED_ERROR, body);
                assert.strictEqual(off.returnValue, '11', body);
                continue;
            }
            const r = await both(body);
            assert.strictEqual(r.on.returnValue, r.off.returnValue, body);
        }
    });

    it('charges builtin results per slot and keeps their values', async function () {
        const body = 'var arr=[];for(var i=0;i<400;i++)arr.push(i);var obj={};for(var i=0;i<40;i++)obj["k"+i]=i;' +
            'var s="a,b,c,d";var m=new Map(),st=new Set();for(var i=0;i<40;i++){m.set(i,i);st.add(i);}' +
            'return [arr.slice(1).length, arr.toReversed()[0], s.split(",").join("+"), s.split("").length,' +
            'Object.keys(arr).length, Object.entries(obj).length, Object.assign({},obj).k3,' +
            'JSON.parse("[{},{},[1,2]]").length, Object.groupBy(arr,function(x){return x%3}).length,' +
            'Map.groupBy(arr,function(x){return x%3}).size, st.union(new Set([99])).size,' +
            'arr.map(Number).length, arr.values().toArray().length, [...arr].length, Object.keys({...obj}).length,' +
            'm.size, st.size].join("|");';
        const r = await both(body);
        assert.strictEqual(r.on.result, r.off.result);
        assert.ok(r.extra >= 400 * 6 * SLOT, String(r.extra));
    });
});

describe('allocation meter run-time charges', function () {
    this.timeout(120000);

    it('charges fn.arguments by argument count and leaves other arguments properties free', async function () {
        const read = await both('function g(){return g.arguments.length}return g(1,2,3,4,5,6,7,8);');
        assert.strictEqual(read.on.result, 8);
        assert.ok(read.extra >= 8 * SLOT, String(read.extra));
        const field = await both('var o={arguments:[1,2,3]};var n=0;for(var i=0;i<10;i++)n+=o.arguments.length;return n;');
        const other = await both('var o={argumentz:[1,2,3]};var n=0;for(var i=0;i<10;i++)n+=o.argumentz.length;return n;');
        assert.strictEqual(field.on.result, 30);
        assert.strictEqual(field.on.gasUsed, other.on.gasUsed);
    });
});
