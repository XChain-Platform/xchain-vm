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
const { spawnSync } = require('child_process');
const XChainVM = require('../../../src/index.js');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');
const select = require('../../../src/index/armed_harness/select.js');
const { MAX_STRUCTURE_DEPTH, MAX_NATIVE_LEVELS, MAX_BOUND_LINKS, MAX_HOST_ARGUMENTS } =
    require('../../../src/index/armed_harness/native_depth/limits.js');
const { assertStartHeights } = require('../../../src/index/height_gates/native_depth.js');
const { textDepth, valueTooDeep, readArguments } = require('../../../src/index/armed_harness/native_depth/host_depth.js');
const { nativeDepthPass } = require('../../../src/index/armed_harness/native_depth/harness_pass.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'native-depth' };
const FAULT = 'out_of_stack: maximum call depth exceeded';

async function run(body, options) {
    const vm = createVM({ maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try { return await execute(vm, 'module.exports=function(xchain){' + body + '};', { network: 'regtest', blockContext: BLOCK, ...options }); }
    finally { vm.endBlock(); }
}

function nest(depth) {
    let value = 1;
    for (let i = 0; i < depth; i++) value = [value];
    return value;
}

function armedAtTheReleaseHeights() {
    assert.deepStrictEqual(XChainVM.NATIVE_DEPTH_ACTIVATION, {
        'BTC:mainnet': 982200, 'LTC:mainnet': 3238700, 'DOGE:mainnet': 6519700,
        'BTC:testnet': 168720, 'LTC:testnet': 5175540, 'DOGE:testnet': 68215100,
    });
    for (const coin of ['BTC', 'LTC', 'DOGE']) {
        assert.strictEqual(XChainVM.isNativeDepthActive('regtest', coin, 0), true);
        for (const network of ['mainnet', 'testnet']) {
            const height = XChainVM.NATIVE_DEPTH_ACTIVATION[coin + ':' + network];
            assert.strictEqual(XChainVM.isNativeDepthActive(network, coin, height - 1), false, network + ' ' + coin);
            assert.strictEqual(XChainVM.isNativeDepthActive(network, coin, height), true, network + ' ' + coin);
        }
        assert.strictEqual(XChainVM.isNativeDepthActive('unknown', coin, 999999999), false, 'unknown ' + coin);
    }
}

describe('native depth gate', function () {
    this.timeout(60000);

    it('is armed at the v1.0.13 heights, active on regtest and unknown elsewhere', armedAtTheReleaseHeights);

    it('refuses a chain that starts this rule and the allocation meter at two heights', function () {
        const heights = { 'BTC:mainnet': 5, 'LTC:mainnet': null };
        assert.doesNotThrow(() => assertStartHeights(heights, { ...heights }, heights));
        assert.doesNotThrow(() => assertStartHeights(heights, { 'BTC:mainnet': 5 }, heights));
        for (const other of [{ ...heights, 'BTC:mainnet': null }, { ...heights, 'BTC:mainnet': 6 }, { ...heights, 'LTC:mainnet': 0 }, {}])
            for (const pair of [[heights, other], [other, heights]]) for (const size of pair)
                assert.throws(() => assertStartHeights(...pair, size), /at that height or earlier, but (BTC|LTC):mainnet has heights/);
    });

    it('lets the metered size limit start earlier than the other two, and refuses it later or missing', function () {
        const heights = { 'BTC:mainnet': 5, 'LTC:mainnet': null };
        for (const early of [5, 4, 0]) assert.doesNotThrow(() => assertStartHeights(heights, heights, { 'BTC:mainnet': early }));
        for (const size of [{}, { 'BTC:mainnet': null }, { 'BTC:mainnet': 6 }, { 'BTC:mainnet': 5, 'LTC:mainnet': 5 }, { 'BTC:mainnet': 5, 'DOGE:mainnet': 0 }])
            assert.throws(() => assertStartHeights(heights, heights, size), /at that height or earlier, but (BTC|LTC|DOGE):mainnet has heights/);
    });

    it('stops the VM from loading with one of the three armed', function () {
        const load = (file, name, height) => spawnSync(process.execPath, ['-e', `
            const file = ${JSON.stringify(require.resolve('../../../src/index/height_gates/' + file))}, gate = require(file);
            const map = { ...gate.${name}, 'BTC:testnet': ${height} };
            require.cache[file].exports = { ...gate, ${name}: map };
            require(${JSON.stringify(require.resolve('../../../src/index.js'))});`], { encoding: 'utf8' });
        for (const [file, name, heights] of [
            ['allocation_meter.js', 'ALLOCATION_METER_ACTIVATION', '168721 and 168720 and 168720'],
            ['metered_size_limit.js', 'METERED_SIZE_LIMIT_ACTIVATION', '168720 and 168720 and 168721'],
        ]) {
            assert.strictEqual(load(file, name, '168720').status, 0);
            const refused = load(file, name, '168721');
            assert.notStrictEqual(refused.status, 0);
            assert.match(refused.stderr, new RegExp('BTC:testnet has heights ' + heights));
        }
    });

    it('carries the rules it builds on and leaves every other combination as it was', function () {
        const mask = select.harnessMask({ nativeDepth: true });
        assert.strictEqual(mask, select.NATIVE_DEPTH_RULES);
        const below = select.withoutNativeDepth(mask);
        assert.notStrictEqual(select.harnessSourceFor(mask), select.harnessSourceFor(below));
        assert.strictEqual(select.finishHarness(below, 'text'), 'text');
        assert.doesNotMatch(select.harnessSourceFor(below), /__pHeld/);
        assert.strictEqual(select.harnessSourceFor(mask), nativeDepthPass(select.harnessSourceFor(below)));
    });

    it('keeps the limits the documentation states', function () {
        assert.deepStrictEqual([MAX_STRUCTURE_DEPTH, MAX_NATIVE_LEVELS, MAX_BOUND_LINKS, MAX_HOST_ARGUMENTS], [256, 528, 64, 16384]);
    });
});

describe('native depth host checks', function () {
    it('counts nesting outside string literals', function () {
        assert.strictEqual(textDepth('[1,{"a":[2]}]'), 3);
        assert.strictEqual(textDepth('["[[[[","\\"[["]'), 1);
        assert.strictEqual(valueTooDeep(nest(5), 5), false);
        assert.strictEqual(valueTooDeep(nest(6), 5), true);
        assert.strictEqual(valueTooDeep(null, 5), false);
    });

    it('refuses argument text that is no list, too long or too deep', function () {
        assert.deepStrictEqual(readArguments('["k",1]'), ['k', 1]);
        assert.strictEqual(readArguments('{"0":"k","length":115000}'), null);
        assert.strictEqual(readArguments(undefined), null);
        assert.strictEqual(readArguments('[' + '1,'.repeat(MAX_HOST_ARGUMENTS) + '1]'), null);
        assert.deepStrictEqual(readArguments(JSON.stringify([nest(256)])), [nest(256)]);
        assert.strictEqual(readArguments(JSON.stringify([nest(257)])), null);
    });

    it('ends a read of a stored value past the limit in the depth fault', async function () {
        const ok = await run('xchain.state.get("deep");return 1', { state: { deep: nest(256) } });
        assert.strictEqual(ok.success, true, ok.error);
        const deep = await run('xchain.state.get("deep");return 1', { state: { deep: nest(300) } });
        assert.strictEqual(deep.error, FAULT);
    });
});

describe('native depth bound functions', function () {
    this.timeout(60000);

    it('binds one function up to the link limit and no further', async function () {
        const body = (n) => `var g=function(){return 7};for(var i=0;i<${n};i++)g=g.bind();return [g(),({}) instanceof g].join()`;
        const at = await run(body(MAX_BOUND_LINKS));
        assert.strictEqual(at.returnValue, '"7,false"', at.error);
        assert.strictEqual((await run(body(MAX_BOUND_LINKS + 1))).error, FAULT);
    });

    it('charges builtins that only call each other, so they never run into the clock', async function () {
        const body = 'var o="a";for(var i=0;i<100;i++)o={toString:"".charAt.bind(o,o)};return ""+o';
        const result = await run(body);
        assert.match(result.error, /^out_of_gas:/);
    });

    it('keeps the names, lengths and text of the builtins it holds', async function () {
        const body = 'var f=[].at,g="".charCodeAt;return [f.name,f.length,g.name,g.length,""+f,[].values===[][Symbol.iterator]].join()';
        assert.strictEqual((await run(body)).returnValue, '"at,1,charCodeAt,1,function at() { [native code] },true"');
    });
});
