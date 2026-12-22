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
 * The allocation price table against the live sandbox: every function the walk
 * reaches has one entry and every entry is reachable, every entry has a sweep
 * exercise, and every price the shared wrapper owns is charged whichever way
 * the function is called. An engine or harness change that adds a builtin fails
 * the first test until the builtin is priced or stripped.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');
const { PRICE_TABLE } = require('../../../src/index/armed_harness/allocation_surface/price_table.js');
const { walkSurface } = require('./helpers/surface_walk.js');
const { EXERCISES, setupFor } = require('./helpers/sweep_exercises.js');
const { functionRows, functionExpression, callIn, CALL_ONLY } = require('./helpers/sweep_rows.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'allocation-prices' };
const CLASSES = ['none', 'const', 'linear', 'refused'];

async function run(vm, body) {
    const r = await execute(vm, 'module.exports=function(){' + body + '};', { network: 'regtest', blockContext: BLOCK });
    assert.strictEqual(r.error, null, body + ' => ' + r.error);
    return r;
}

// Gas one call adds to a contract that is otherwise the same.
async function costOfCall(vm, path, form, size) {
    const [receiver, args] = EXERCISES.get(path)[size];
    const call = callIn(form, path, [receiver, args]).replace(/#/g, 'q');
    let pre = 'var q=7,f=' + functionExpression(path) + ',z=0;';
    if (form === 'apply') pre += 'var fa=[' + args + '];';
    if (form === 'bind') pre += 'var fb=f.bind(' + (receiver === 'none' ? 'undefined' : receiver) +
        (args && !args.includes('#') ? ',' + args : '') + ');';
    pre = pre.replace(/#/g, 'q');
    pre = setupFor(pre + call) + pre;
    const without = await run(vm, pre + 'z;');
    const withCall = await run(vm, pre + call + ';z;');
    return withCall.gasUsed - without.gasUsed;
}

describe('allocation price table', function () {
    this.timeout(300000);
    let surface;

    before(async function () { surface = (await walkSurface('regtest')).functions.map((f) => f.path); });

    it('has an entry for every function the live sandbox reaches, and no other', function () {
        const live = new Set(surface);
        assert.ok(live.size > 350, 'the walk stopped early: ' + live.size);
        assert.deepStrictEqual(surface.filter((path) => !PRICE_TABLE.has(path)), [], 'reachable and unpriced');
        assert.deepStrictEqual([...PRICE_TABLE.keys()].filter((path) => !live.has(path)), [], 'priced and unreachable');
    });

    it('would report a function the table does not name', async function () {
        const vm = createVM({ maxCpuTimeMs: 60000 });
        vm.beginBlock();
        try {
            const r = await run(vm, 'return typeof Reflect+typeof RegExp+typeof BigInt+typeof Proxy;');
            assert.strictEqual(JSON.parse(r.returnValue), 'undefined'.repeat(4));
        } finally { vm.endBlock(); }
        const short = new Map(PRICE_TABLE);
        short.delete('Number.prototype.toString');
        assert.deepStrictEqual(surface.filter((path) => !short.has(path)), ['Number.prototype.toString']);
    });

    it('states one class per entry, a gas or k for every charged one, and a sweep row for all', function () {
        const swept = functionRows().map((row) => row.name);
        for (const [path, price] of PRICE_TABLE) {
            assert.ok(CLASSES.includes(price.class), path);
            if (price.class === 'const') assert.ok(price.gas > 0, path);
            if (price.class === 'linear') assert.ok(price.k > 0 && (price.unit || price.by), path);
            assert.ok(swept.some((name) => name.startsWith(path + ' ')), 'no sweep row: ' + path);
        }
        assert.deepStrictEqual([...EXERCISES.keys()].filter((path) => !PRICE_TABLE.has(path)), []);
    });
});

describe('allocation price wrapper', function () {
    this.timeout(300000);

    it('charges each price it owns through a direct call, call, apply and bind', async function () {
        const vm = createVM({ maxCpuTimeMs: 60000 });
        const short = [];
        vm.beginBlock();
        try {
            for (const [path, price] of PRICE_TABLE) {
                if (price.by || !(price.gas > 0) || price.class === 'refused') continue;
                const forms = CALL_ONLY.includes(path) ? ['call', 'apply', 'bind'] : ['direct', 'call', 'apply', 'bind'];
                for (const form of forms) {
                    const cost = await costOfCall(vm, path, form, 'small');
                    if (cost < price.gas) short.push([path, form, cost, price.gas]);
                }
            }
        } finally { vm.endBlock(); }
        assert.deepStrictEqual(short, []);
    });

    it('charges a linear price by the size of the input before the call', async function () {
        const vm = createVM({ maxCpuTimeMs: 60000 });
        const flat = [];
        vm.beginBlock();
        try {
            for (const [path, price] of PRICE_TABLE) {
                if (price.by || price.class !== 'linear' || !EXERCISES.get(path).large) continue;
                const small = await costOfCall(vm, path, 'direct', 'small');
                const large = await costOfCall(vm, path, 'direct', 'large');
                if (large <= small + price.k * 16) flat.push([path, small, large]);
            }
        } finally { vm.endBlock(); }
        assert.deepStrictEqual(flat, []);
    });

    it('refuses Array.fromAsync', async function () {
        const vm = createVM();
        vm.beginBlock();
        try {
            const r = await execute(vm, 'module.exports=function(){return Array.fromAsync([1])};',
                { network: 'regtest', blockContext: BLOCK });
            assert.match(String(r.error), /Array\.fromAsync is not available/);
        } finally { vm.endBlock(); }
    });
});
