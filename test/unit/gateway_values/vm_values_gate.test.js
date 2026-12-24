// @ts-nocheck
//
// Copyright © 2025–2026 Dankest, LLC
// Based on XChain Platform by Dankest, LLC – https://dankest.llc
//
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// This file is part of XChain Platform. Licensed under the GNU Affero
// General Public License v3.0 or later; see LICENSE.md.

'use strict';

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const XChainVM = require('../../../src/index.js');
const {
    build, baseReadOnly, mkGas, mkState, mkCollector, SCHEDULE, buildGateway,
} = require('../gateway/gateway.test/helpers/gateway.js');
const {
    GATEWAY_OWN_KEY_ACTIVATION, isGatewayOwnKeyActive,
} = require('../../../src/index/height_gates/gateway_own_key.js');
const {
    ATTEST_REQUEST_BYTES_ACTIVATION, isAttestRequestBytesActive,
} = require('../../../src/index/height_gates/attest_request_bytes.js');

function request(payload, overrides) {
    const data = baseReadOnly(Object.assign({
        attestRequestBytesOn: true,
        providerRequestBytes: { http_get: 2048, llm: 8192 },
    }, overrides));
    const gateway = buildGateway(
        mkGas(), mkState(), mkCollector(), data, SCHEDULE, { reverted: false });
    return gateway.attestation.request('http_get', payload, 'cb', [], {
        redundancy: 1, deadlineBlocks: 10,
    });
}

function makeVm(execution) {
    return new XChainVM({
        gasSchedule: SCHEDULE,
        gasCeiling: 1000000,
        execution,
        limits: {
            maxCpuTimeMs: 5000, maxMemory: 8, maxEmissions: 50,
            maxStateKeys: 10000, maxStateValueSize: 65536, maxCodeSize: 65536,
        },
    });
}

describe('VM value hardening activation gates', function () {
    it('arms live networks at the v1.0.13 instants and enables both rules on regtest', function () {
        for (const map of [GATEWAY_OWN_KEY_ACTIVATION, ATTEST_REQUEST_BYTES_ACTIVATION]) {
            assert.strictEqual(map.mainnet, 1798588800);
            assert.strictEqual(map.testnet, 1798372800);
            assert.strictEqual(map.regtest, 0);
            assert.strictEqual(Object.isSealed(map), true);
        }
        assert.strictEqual(isGatewayOwnKeyActive('regtest', 0), true);
        assert.strictEqual(isAttestRequestBytesActive('regtest', 0), true);
        assert.strictEqual(isGatewayOwnKeyActive('mainnet', 1798588799), false);
        assert.strictEqual(isGatewayOwnKeyActive('mainnet', 1798588800), true);
        assert.strictEqual(isAttestRequestBytesActive('testnet', 1798372799), false);
        assert.strictEqual(isAttestRequestBytesActive('testnet', 1798372800), true);
        assert.strictEqual(isAttestRequestBytesActive('unknown', 0), false);
    });

    it('returns inherited accessor keys before the gate and null after it', function () {
        const legacy = build({ params: ['a', 'b'], gatewayOwnKeyOn: false }).gw;
        assert.strictEqual(legacy.getInputParam('length'), 2);
        assert.strictEqual(legacy.getBalance('constructor', 'name'), 'Object');
        assert.deepStrictEqual(legacy.getTokenInfo('__proto__'), {});

        const hardened = build({ params: ['a', 'b'], gatewayOwnKeyOn: true }).gw;
        assert.strictEqual(hardened.getInputParam('length'), null);
        assert.strictEqual(hardened.getInputParam('0'), null);
        assert.strictEqual(hardened.getInputParam(0), 'a');
        assert.strictEqual(hardened.getBalance('constructor', 'name'), null);
        assert.strictEqual(hardened.getBalance('addrA', '__proto__'), null);
        assert.strictEqual(hardened.getBalance('addrA', 'TOK'), '500');
        assert.strictEqual(hardened.getTokenInfo('__proto__'), null);
        assert.deepStrictEqual(hardened.getTokenInfo('TOK'), { supply: '1000' });
    });

    it('enforces a provider request limit only when the gate and map apply', function () {
        assert.match(request('x'.repeat(2048)), /^[0-9a-f]{64}$/);
        assert.throws(
            () => request('x'.repeat(2049)),
            /requestPayload 2049 bytes exceeds the "http_get" provider max of 2048 bytes/);
        assert.match(request('x'.repeat(2049), { attestRequestBytesOn: false }), /^[0-9a-f]{64}$/);
        assert.match(request('x'.repeat(2049), { providerRequestBytes: null }), /^[0-9a-f]{64}$/);
        assert.match(request('x'.repeat(2049), { providerRequestBytes: { llm: 8192 } }), /^[0-9a-f]{64}$/);
    });
});

// The bridge guard in isolation: a gateway method that returns a value JSON cannot carry.
function bridgedTokenInfo(value, gatewayOwnKeyOn) {
    const bridged = {};
    const context = { global: { setSync: (name, reference) => { bridged[name] = reference; } } };
    const gateway = Object.assign(build().gw, { getTokenInfo: () => value });
    XChainVM.prototype.injectGateway(context, gateway, gatewayOwnKeyOn);
    const { __getTokenInfo: reference } = bridged;
    return reference.deref()(JSON.stringify(['TOK']));
}

describe('VM value hardening activation gates', function () {
    it('bridges a non-JSON result as null only at or above the gate', function () {
        for (const value of [() => 1, Symbol('s')]) {
            assert.strictEqual(bridgedTokenInfo(value, false), '\x01undefined');
            assert.strictEqual(bridgedTokenInfo(value, true), null);
        }
        for (const gateOn of [false, true]) {
            assert.strictEqual(bridgedTokenInfo({ supply: '1' }, gateOn), '\x01{"supply":"1"}');
            assert.strictEqual(bridgedTokenInfo(null, gateOn), null);
        }
    });

    it('hands the bridge the flag each network resolves for the accessors', async function () {
        this.timeout(30000);
        const vm = makeVm('in-process');
        const seen = [];
        vm.injectGateway = function (context, gateway, gatewayOwnKeyOn) {
            seen.push([gateway.getInputParam('length'), gatewayOwnKeyOn]);
            return XChainVM.prototype.injectGateway.call(this, context, gateway, gatewayOwnKeyOn);
        };
        try {
            for (const network of ['mainnet', 'testnet', 'regtest']) {
                const result = await vm.execute({
                    code: 'module.exports = function() { return 1; };',
                    state: {}, method: 'default', params: ['a', 'b'],
                    caller: 'caller', contractAddress: 'C:BTC:1', network,
                    blockContext: { height: 1, timestamp: 1800000000, hash: 'h' },
                });
                assert.strictEqual(result.success, true, network + ': ' + result.error);
            }
        } finally {
            await vm.shutdown();
        }
        assert.deepStrictEqual(seen, [[null, true], [null, true], [null, true]]);
    });
});

describe('VM value hardening activation gates', function () {
    it('returns null for prototype keys through both executor bridges', async function () {
        this.timeout(30000);
        const code = `module.exports = function(xchain) {
            return [xchain.getTokenInfo('__proto__'),
                xchain.getBalance('constructor', 'name'),
                xchain.getInputParam('length'), xchain.getTokenInfo('toString')];
        };`;
        for (const execution of ['in-process', 'subprocess']) {
            const vm = makeVm(execution);
            try {
                vm.beginBlock();
                const result = await vm.execute({
                    code, state: {}, method: 'default', params: ['a', 'b'],
                    caller: 'caller', contractAddress: 'C:BTC:1', network: 'regtest',
                    blockContext: { height: 1, timestamp: 0, hash: 'h' },
                    balances: {}, tokenInfo: { TOK: { supply: '1' } },
                });
                vm.endBlock();
                assert.strictEqual(result.success, true, execution + ': ' + result.error);
                assert.deepStrictEqual(JSON.parse(result.returnValue), [null, null, null, null]);
            } finally {
                await vm.shutdown();
            }
        }
    });

    it('throws the provider payload error at call time through both executors', async function () {
        this.timeout(30000);
        const code = `module.exports = function(xchain) {
            try {
                xchain.attestation.request('http_get', 'x'.repeat(2049), 'cb', []);
                return 'accepted';
            } catch (error) { return error.message; }
        };`;
        for (const execution of ['in-process', 'subprocess']) {
            const vm = makeVm(execution);
            try {
                vm.beginBlock();
                const result = await vm.execute({
                    code, state: {}, method: 'default', params: [],
                    caller: 'caller', contractAddress: 'C:BTC:1', contractIndex: 1,
                    txHash: 'aa'.repeat(32), rootActionIndex: 0, network: 'regtest',
                    blockContext: { height: 1, timestamp: 0, hash: 'h' },
                    providerRequestBytes: { http_get: 2048, llm: 8192 },
                });
                vm.endBlock();
                assert.strictEqual(result.success, true, execution + ': ' + result.error);
                assert.match(JSON.parse(result.returnValue),
                    /requestPayload 2049 bytes exceeds the "http_get" provider max of 2048 bytes/);
            } finally {
                await vm.shutdown();
            }
        }
    });
});
