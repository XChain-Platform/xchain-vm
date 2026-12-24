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
 * XChain VM: isolate heap limit under the allocation meter
 *
 * Armed, the heap limit is one constant of the gas schedule on every path that
 * runs a contract, whatever limit the caller configured, so gas and never the
 * caller's setting ends a run. Not armed, the configured limit is used as
 * before.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const XChainVM = require('../../../src/index.js');
const { createVM, execute, GAS_SCHEDULE, DEFAULT_LIMITS } = require('../../fuzz/helpers/harness.js');
const { ContractSimulator } = require('../../../src/toolkit/simulator.js');
const { ALLOCATION_HEAP_LIMIT_MB } = require('../../../src/metering/allocation_costs.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'heap-limit' };
const MIB = 1048576;
// Constructor slack: about 28 MiB kept for under 700,000 gas, so it finishes under the
// fixed limit and dies under the 8 MB every production caller configures.
const SLACK = 'function C(z){if(z===true){' + Array.from({ length: 250 }, (_, i) => 'this.p' + i + '=1').join(';') + '}}' +
    'globalThis.first=new C(true);var of=Array.of;';
const HEAVY = 'module.exports=function(){' + SLACK + 'var a=globalThis.keep=[];for(var i=0;i<33;i++)a.push(' +
    Array(400).fill('of.call(C)').join(',') + ');return a.length};';

// Run one contract in process and read the limit its isolate was given.
async function limitOf(maxMemory, network, coin, height) {
    const vm = createVM({ maxMemory });
    let limit = null;
    const dispose = vm.isolateManager.dispose.bind(vm.isolateManager);
    vm.isolateManager.dispose = (isolate) => {
        if (isolate && !isolate.isDisposed) limit = isolate.getHeapStatisticsSync().heap_size_limit / MIB;
        dispose(isolate);
    };
    vm.beginBlock();
    try {
        const r = await execute(vm, 'module.exports=function(){return 1};', { network, contractAddress: 'C:' + (coin || 'BTC') + ':1',
            blockContext: { ...BLOCK, height: height || 0 } });
        assert.strictEqual(r.error, null);
    } finally { vm.endBlock(); }
    return limit;
}

// The engine adds its young space to the limit it was given: 3 MiB for a small limit, 24 for a large one.
const near = (limit, given) => limit >= given && limit <= given + (given < 128 ? 4 : 24);

async function runHeavy(network, maxMemory, execution) {
    const vm = new XChainVM({ execution, gasSchedule: GAS_SCHEDULE, gasCeiling: 1000000, limits: { ...DEFAULT_LIMITS, maxMemory, maxCpuTimeMs: 30000 } });
    vm.beginBlock();
    try { return await execute(vm, HEAVY, { network, blockContext: BLOCK }); }
    finally { vm.endBlock(); await vm.shutdown(); }
}

describe('isolate heap limit under the allocation meter', function () {
    this.timeout(120000);

    it('is 512 MB', function () { assert.strictEqual(ALLOCATION_HEAP_LIMIT_MB, 512); });

    it('replaces whatever limit the caller configured where the meter is armed', async function () {
        for (const maxMemory of [8, 64, 1024]) {
            const limit = await limitOf(maxMemory, 'regtest');
            assert.ok(near(limit, ALLOCATION_HEAP_LIMIT_MB), maxMemory + ' => ' + limit);
        }
    });

    it('leaves the configured limit alone where the meter is not armed', async function () {
        for (const network of ['mainnet', 'testnet']) for (const maxMemory of [8, 64]) {
            const height = network === 'mainnet' ? 982199 : 168719;
            const limit = await limitOf(maxMemory, network, 'BTC', height);
            assert.ok(near(limit, maxMemory), network + ' ' + maxMemory + ' => ' + limit);
        }
    });

    it('gives one result in process and in a worker, whatever the caller configured', async function () {
        const [runs, off] = await Promise.all(['regtest', 'mainnet'].map((network) => Promise.all(
            [['in-process', 8], ['subprocess', 8], ['subprocess', 1024]].map(([execution, maxMemory]) => runHeavy(network, maxMemory, execution)))));
        for (const r of runs) assert.strictEqual(r.success, true, r.error);
        assert.strictEqual(new Set(runs.map((r) => JSON.stringify([r.returnValue, r.gasUsed]))).size, 1);
        for (const r of off.slice(0, 2)) assert.match(String(r.error), /^out_of_(memory|resource)/);
    });

    it('reaches the simulator', async function () {
        const sim = new ContractSimulator({ network: 'regtest' });
        const r = await sim.vm.execute({ code: HEAVY, state: {}, method: 'default', params: [], caller: 'addr', network: 'regtest',
            contractAddress: 'C:BTC:1', contractIndex: 1, blockContext: BLOCK });
        assert.strictEqual(sim.limits.maxMemory, 8);
        assert.strictEqual(r.success, true, r.error);
    });
});
