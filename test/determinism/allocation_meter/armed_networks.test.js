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
 * Mainnet reaches functions that regtest strips, generators and WebAssembly, until
 * each chain's own sandbox height, so a price table that covers regtest does not
 * cover every live height. The allocation meter may only be given a height on a chain
 * where every function a contract can reach has a table entry, and where the rules its
 * prices lean on are already armed. This walks each chain the gate names at the height
 * it names, and later, and fails on any function without a price or any such rule that
 * is not armed there.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { XChainVM } = require('../../fuzz/helpers/harness.js');
const { PRICE_TABLE } = require('../../../src/index/armed_harness/allocation_surface/price_table.js');
const { walkSurface } = require('./helpers/surface_walk.js');

// Past every per-coin height any gate names, and the block time the walk runs at.
const LATER = 1000000000;
const WALK_TIME = 1900000000;

// Every function without a price, as [chain, height, path], over the chains `map` arms.
async function unpricedWhereArmed(map, table) {
    const missing = [];
    for (const [key, armedAt] of Object.entries(map)) {
        if (armedAt === null) continue;
        const [coin, network] = key.split(':');
        for (const height of [armedAt, LATER]) {
            const { functions, failed } = await walkSurface(network, { coin, height });
            assert.ok(functions.length > 350, key + ' walk stopped early: ' + functions.length);
            assert.deepStrictEqual(failed, [], key);
            for (const { path } of functions) if (!table.has(path)) missing.push([key, height, path]);
        }
    }
    return missing;
}

// The rules the prices lean on: the native stack rule carries the error constructors'
// price and holds a native's callbacks to a fixed depth; the native input rule fails a
// length or an iterator method that a contract getter answers; the next three charge the
// steps of iterator helpers, callbacks and conversions; the last four cover toArray, the
// JSON.stringify walk and the collection constructors, which the meter charges through.
const COMPANIONS = {
    isNativeStackTerminalActive: (vm, network, coin, height) => vm.isNativeStackTerminalActive(network, coin, height),
    isObservableNativeInputMeterActive: (vm, network, coin, height, time) => vm.isObservableNativeInputMeterActive(network, time),
    isPerElementMeterActive: (vm, network, coin, height, time) => vm.isPerElementMeterActive(network, time),
    isApplyLengthMeterActive: (vm, network, coin, height, time) => vm.isApplyLengthMeterActive(network, time),
    isToNumberSizeMeterActive: (vm, network, coin, height, time) => vm.isToNumberSizeMeterActive(network, time),
    isIterSetMeterActive: (vm, network, coin, height, time) => vm.isIterSetMeterActive(network, time),
    isJsonStringifyHookActive: (vm, network, coin, height, time) => time >= (vm.JSON_STRINGIFY_HOOK_ACTIVATION[network] ?? Infinity),
    isJsonStringifyReentryActive: (vm, network, coin, height) => vm.isJsonStringifyReentryActive(network, coin, height),
    isPkg3SandboxActive: (vm, network, coin, height) => vm.isPkg3SandboxActive(network, coin, height),
};

// Every companion rule not armed where `map` arms the meter, as [chain, height, rule].
function companionsMissing(map, vm) {
    const missing = [];
    for (const [key, armedAt] of Object.entries(map)) {
        if (armedAt === null) continue;
        const [coin, network] = key.split(':');
        for (const height of [armedAt, LATER]) for (const [rule, active] of Object.entries(COMPANIONS))
            if (active(vm, network, coin, height, WALK_TIME) !== true) missing.push([key, height, rule]);
    }
    return missing;
}

(XChainVM ? describe : describe.skip)('allocation meter on a live network', function () {
    this.timeout(300000);

    it('has a price for every function reachable on each chain it is armed on', async function () {
        const map = XChainVM.ALLOCATION_METER_ACTIVATION;
        assert.deepStrictEqual(Object.keys(map).sort(), ['BTC:mainnet', 'BTC:testnet', 'DOGE:mainnet',
            'DOGE:testnet', 'LTC:mainnet', 'LTC:testnet']);
        assert.deepStrictEqual(await unpricedWhereArmed(map, PRICE_TABLE), [],
            'price or strip these before arming the allocation meter');
    });

    it('is only armed where the native stack rule and the rules its prices lean on are', function () {
        assert.deepStrictEqual(companionsMissing(XChainVM.ALLOCATION_METER_ACTIVATION, XChainVM), [],
            'arm these first, or give the allocation meter a later height');
        assert.deepStrictEqual(companionsMissing({ 'BTC:regtest': 0, 'LTC:regtest': 0, 'DOGE:regtest': 0 }, XChainVM), []);
    });

    it('would report a native stack rule that is not armed at the height, on every chain', function () {
        const stack = XChainVM.NATIVE_STACK_TERMINAL_ACTIVATION;
        for (const key of Object.keys(XChainVM.ALLOCATION_METER_ACTIVATION)) {
            // One block below the native stack height, or any height while it has none.
            const height = stack[key] === null ? 1 : stack[key] - 1;
            const rules = companionsMissing({ [key]: height }, XChainVM).filter(([, at]) => at === height).map(([, , rule]) => rule);
            assert.ok(rules.includes('isNativeStackTerminalActive'), key + ' ' + height + ' ' + rules);
        }
        const without = { ...XChainVM, isObservableNativeInputMeterActive: () => false };
        for (const rule of Object.keys(COMPANIONS)) without[rule] = without[rule] || XChainVM[rule];
        assert.ok(companionsMissing({ 'BTC:regtest': 0 }, without).some(([, , rule]) => rule === 'isObservableNativeInputMeterActive'));
    });

    it('would report WebAssembly on mainnet below the height that strips it', async function () {
        const missing = await unpricedWhereArmed({ 'BTC:mainnet': 1, 'LTC:mainnet': null }, PRICE_TABLE);
        assert.ok(missing.some(([key, height, path]) => key === 'BTC:mainnet' && height === 1 &&
            path === 'globalThis.WebAssembly.compile'), JSON.stringify(missing));
    });

    it('would report a function that lost its entry on any chain', async function () {
        const short = new Map(PRICE_TABLE);
        short.delete('Number.prototype.toString');
        for (const key of ['LTC:mainnet', 'DOGE:testnet']) {
            const missing = await unpricedWhereArmed({ [key]: LATER }, short);
            assert.ok(missing.some(([, , path]) => path === 'Number.prototype.toString'), key);
        }
    });
});
