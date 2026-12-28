// @ts-nocheck
//
// Copyright (c) 2025-2026 Dankest, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

'use strict';

const assert = require('assert');
const { buildGateway } = require('../../../src/gateway.js');
const XChainVM = require('../../../src/index.js');
const simulator = require('../../../src/toolkit/simulator.js');

const SCHEDULE = {
    VM_COMPUTATION: 1, VM_STATE_READ: 100, VM_STATE_WRITE: 200,
    VM_STATE_DELETE: 100, VM_ORACLE_READ: 100, VM_CROSSCHAIN_READ: 100,
    VM_ATTEST_REQUEST: 5000, VM_EMISSION: 500,
    VM_XCALL_REQUEST: 2000, VM_XCALL_CALLBACK: 20000
};

function gateway(readOnly) {
    const gas = { charge() {} };
    const state = { get() {}, has() {}, set() {}, delete() {} };
    const collector = {
        actions: [], add() {}, addLog() {}, isLogFull() { return false; }, getLogCount() { return 0; }
    };
    return buildGateway(gas, state, collector, {
        caller: 'caller', contractAddress: 'C:BTC:1', contractIndex: 1,
        txHash: 'a'.repeat(64), params: [], blockContext: { height: 0, timestamp: 0, hash: 'h' },
        callDepth: 0, maxCallDepth: 4, minCallGas: 5000, crossHops: 0,
        network: 'regtest', coin: 'BTC', ...readOnly
    }, SCHEDULE, { reverted: false });
}

describe('VM payable-address gateway gate', function () {
    it('exposes the chain-bound validator only when the gate is active', function () {
        const off = gateway({ payableAddressOn: false });
        const on = gateway({ payableAddressOn: true });
        assert.strictEqual(off.isPayableAddress, undefined);
        assert.strictEqual(typeof on.isPayableAddress, 'function');
        assert.strictEqual(on.isPayableAddress('mxchainburnaddressXXXXXXXXXXa8EAfp'), true);
        assert.strictEqual(on.isPayableAddress('C:BTC:9'), false);
    });

    it('keeps the contract method absent below the gate and enables it on regtest', async function () {
        const vm = new XChainVM({
            gasSchedule: { ...simulator.DEFAULT_GAS_SCHEDULE },
            gasCeiling: simulator.DEFAULT_GAS_CEILING,
            limits: { ...simulator.DEFAULT_LIMITS },
            execution: 'in-process'
        });
        const code = "module.exports={probe:function(x){var f=typeof x.isPayableAddress;return f+':' +(f==='function'?x.isPayableAddress(x.getInputParam(0)):'absent');}};";
        const base = {
            code, state: {}, method: 'probe', params: ['mxchainburnaddressXXXXXXXXXXa8EAfp'],
            caller: 'caller', contractAddress: 'C:BTC:1',
            blockContext: { height: 0, timestamp: 0, hash: 'h' }
        };
        const off = await vm.execute({ ...base, network: 'mainnet' });
        const testnet = await vm.execute({ ...base, network: 'testnet' });
        const on = await vm.execute({ ...base, network: 'regtest' });
        assert.strictEqual(JSON.parse(off.returnValue), 'undefined:absent');
        assert.strictEqual(JSON.parse(testnet.returnValue), 'undefined:absent');
        assert.strictEqual(JSON.parse(on.returnValue), 'function:true');
        await vm.shutdown();
    });
});
