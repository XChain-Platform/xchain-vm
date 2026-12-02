/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * This file is part of XChain Platform. Licensed under the GNU Affero
 * General Public License v3.0 or later; see LICENSE.md. A commercial
 * license (without AGPL source-disclosure terms) is available -
 * contact legal@dankest.llc.
 *
 **********************************************************************
 * Security regression: JSON.stringify value hooks cannot bypass the F-NR
 * structural-depth guard after their dedicated flag day.
 *
 * __guardNativeDepth walks only the VALUE ARGUMENT itself -- array elements
 * and own-enumerable-property values, read once, before the native
 * JSON.stringify runs. A spine that the direct walk cannot see, because it
 * is produced by a toJSON() call, substituted by a replacer's return value,
 * or handed back by a getter that answers shallow on the guard's read and
 * deep on the native serializer's later read of the same key, never trips
 * the pre-check. The native call then recurses into the real spine with no
 * guard at all.
 *
 * "direct spine" is the known-good control: the identical spine, with no
 * hook, must trip the deterministic out_of_stack fault. A toJSON method or
 * replacer that produces that spine must take the same fault. An accessor is
 * read once and its first answer is the value handed to the serializer.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const { createVM, execute, XChainVM } = require('../fuzz/helpers/harness.js');

const BINARY_ALLOC_GATE = (XChainVM && XChainVM.BINARY_ALLOC_GATE_BLOCK_TIME) || 1786060800;
// Mainnet runs the hook rule from genesis, but the hook resolution rides the F-NR
// native-depth guard (__nrGuardOn), which arms at BINARY_ALLOC_GATE_BLOCK_TIME, so
// mainnet probes run at the later of the two instants.
const HOOK_GATE = (XChainVM && typeof XChainVM.JSON_STRINGIFY_HOOK_GATE_BLOCK_TIME === 'number')
    ? Math.max(XChainVM.JSON_STRINGIFY_HOOK_GATE_BLOCK_TIME, BINARY_ALLOC_GATE)
    : BINARY_ALLOC_GATE;
// Testnet arms the hook rule at its own instant, after the native-depth guard, so the
// gate crossing and the legacy hook-bearing outcome are measured there.
const TESTNET_HOOK_GATE = (XChainVM && XChainVM.JSON_STRINGIFY_HOOK_ACTIVATION.testnet) || 1791061097;
const DEPTH_LIMIT = (XChainVM && XChainVM.MAX_STACK_DEPTH_MUSL) || 256;

const OUT_OF_STACK = 'out_of_stack: maximum call depth exceeded';

// A plain loop, never recursion, so BUILDING the spine cannot itself trip a
// real JS stack limit: DEPTH_LIMIT + 1 nested single-element arrays, one
// level past the injected __NR_DEPTH_LIMIT.
const SPINE_BUILDER = `
        var spine = [];
        for (var __i = 0; __i < ${DEPTH_LIMIT}; __i++) { spine = [spine]; }
    `;

const VALUE_HOOK_SPINE = `module.exports = function(xchain) {
    ${SPINE_BUILDER}
    var wrapped = { toJSON: function() { return spine; } };
    return JSON.stringify(wrapped);
};`;

const blockContext = (t) => ({ height: 100, timestamp: t, hash: 'gate' });

async function run(code, timestamp, network) {
    const vm = createVM();
    vm.beginBlock();
    const r = await execute(vm, code, { method: 'default', network, blockContext: blockContext(timestamp) });
    vm.endBlock();
    return r;
}

function registerDirectSpineTests() {
    it('passed directly, the spine ends out_of_stack', async function () {
        const code = `module.exports = function(xchain) {
            ${SPINE_BUILDER}
            return JSON.stringify(spine);
        };`;
        const r = await run(code, BINARY_ALLOC_GATE);
        assert.strictEqual(r.success, false,
            `direct spine must fault, not return; got returnValue=${r.returnValue}`);
        assert.strictEqual(r.error, OUT_OF_STACK,
            `expected the frozen out_of_stack fault, got ${r.error}`);
    });
}

function registerValueHookTests() {
    it('toJSON: a shallow wrapper whose toJSON() returns the spine', async function () {
        const code = `module.exports = function(xchain) {
            ${SPINE_BUILDER}
            var wrapped = { toJSON: function() { return spine; } };
            return JSON.stringify(wrapped);
        };`;
        const r = await run(code, HOOK_GATE);
        assert.strictEqual(r.success, false,
            `toJSON-hooked spine must fault the same as the direct spine; got returnValue=${r.returnValue}`);
        assert.strictEqual(r.error, OUT_OF_STACK,
            `expected the frozen out_of_stack fault, got ${r.error}`);
    });

    it('replacer: a shallow value whose replacer substitutes the spine', async function () {
        const code = `module.exports = function(xchain) {
            ${SPINE_BUILDER}
            var shallow = { x: 1 };
            function replacer(key, val) { return key === 'x' ? spine : val; }
            return JSON.stringify(shallow, replacer);
        };`;
        const r = await run(code, HOOK_GATE);
        assert.strictEqual(r.success, false,
            `replacer-hooked spine must fault the same as the direct spine; got returnValue=${r.returnValue}`);
        assert.strictEqual(r.error, OUT_OF_STACK,
            `expected the frozen out_of_stack fault, got ${r.error}`);
    });

    it('own getter: shallow on the first read, the spine on the second', async function () {
        const code = `module.exports = function(xchain) {
            ${SPINE_BUILDER}
            var reads = 0;
            var obj = { get x() { reads++; return reads === 1 ? { y: 1 } : spine; } };
            return JSON.stringify(obj);
        };`;
        const r = await run(code, HOOK_GATE);
        assert.strictEqual(r.success, true,
            `getter must serialize its first answer without a second read; got ${r.error}`);
        assert.strictEqual(JSON.parse(r.returnValue), '{"x":{"y":1}}');
    });
}

async function assertRegtestGenesisGate() {
    assert.strictEqual(XChainVM.jsonStringifyHookGateTime('regtest'), 0,
        'regtest must resolve to an active-since-genesis hook gate');
    const t = BINARY_ALLOC_GATE + 1;
    assert.ok(t < XChainVM.JSON_STRINGIFY_HOOK_ACTIVATION.testnet,
        'regtest probe must remain below the testnet hook gate');
    const r = await run(VALUE_HOOK_SPINE, t, 'regtest');
    assert.strictEqual(r.success, false,
        `regtest gate zero must be active above the binary-allocation gate; got ${r.returnValue}`);
    assert.strictEqual(r.error, OUT_OF_STACK);
}

async function assertNetworkGateIsolation() {
    const activation = XChainVM.JSON_STRINGIFY_HOOK_ACTIVATION;
    const original = activation.testnet;
    const t = BINARY_ALLOC_GATE + 1;
    assert.ok(t >= BINARY_ALLOC_GATE, 'isolation timestamp must arm the native-depth prerequisite');
    assert.strictEqual(activation.mainnet, 0, 'mainnet runs the hook rule from genesis');
    try {
        // Raise testnet's threshold one second past the probe: mainnet faults at its
        // genesis gate while testnet keeps the legacy outcome below its own threshold.
        activation.testnet = t + 1;
        const testnet = await run(VALUE_HOOK_SPINE, t, 'testnet');
        const mainnet = await run(VALUE_HOOK_SPINE, t, 'mainnet');
        assert.strictEqual(mainnet.success, false,
            `mainnet must be active from its genesis gate; got ${mainnet.returnValue}`);
        assert.strictEqual(mainnet.error, OUT_OF_STACK);
        assert.strictEqual(testnet.success, true,
            `testnet must remain below its own threshold; got ${testnet.error}`);
    } finally {
        activation.testnet = original;
    }
}

function registerGateTests() {
    this.timeout(30000);

    it('keeps a hook-free value byte- and gas-identical across the gate', async function () {
        const code = `module.exports = function(xchain) {
            return JSON.stringify({ a: [1, { b: 'value' }], c: true });
        };`;
        const before = await run(code, TESTNET_HOOK_GATE - 1, 'testnet');
        const after = await run(code, TESTNET_HOOK_GATE, 'testnet');
        assert.strictEqual(before.success, true);
        assert.strictEqual(after.success, true);
        assert.strictEqual(after.returnValue, before.returnValue, 'serialized bytes must not move at the gate');
        assert.strictEqual(after.gasUsed, before.gasUsed, 'hook-free gas must not move at the gate');
    });

    it('keeps the legacy hook-bearing outcome below the gate', async function () {
        const code = `module.exports = function(xchain) {
            ${SPINE_BUILDER}
            var wrapped = { toJSON: function() { return spine; } };
            return JSON.stringify(wrapped);
        };`;
        const r = await run(code, TESTNET_HOOK_GATE - 1, 'testnet');
        assert.strictEqual(r.success, true,
            `the pre-gate value hook must keep the legacy successful outcome; got ${r.error}`);
    });

    it('activates regtest gate zero once the native-depth prerequisite is active',
        assertRegtestGenesisGate);
    it('keeps testnet inactive below its own threshold while mainnet is active from genesis',
        assertNetworkGateIsolation);

    describe('direct spine', registerDirectSpineTests);
    describe('value hook', registerValueHookTests);
}

(XChainVM ? describe : describe.skip)('JSON.stringify value-hook depth gate', registerGateTests);
