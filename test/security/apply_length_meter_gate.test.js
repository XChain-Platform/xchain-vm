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
 * Function.prototype.apply argument-length metering gate.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const { describe } = require('../helpers/deep_stack/suite.js')(__filename);
const runtime = require('../../src/index.js');
const { sourceGas } = require('../../src/metering/source_price.js');
const { createVM, execute, XChainVM } = require('../fuzz/helpers/harness.js');

const K = 100000;
const WALL_MS = 30000;
const LATE = { height: 100, timestamp: 4000000000, hash: 'abc123' };
const ARR = `var a=new Array(${K}).fill(7);`;
// Argument lists stay under the depth budget the native stack rule holds pushed
// arguments to (regtest arms it), so these settle on gas, not out_of_stack.
const APPLY_K = 8000;
const APPLY_ARR = `var a=new Array(${APPLY_K}).fill(7);`;
const wrap = (body) => `module.exports = function(xchain) { ${body} };`;

function registerGateIsolationTest(run) {
    it('disarming the shared apply and sparse-callback gate does not disarm iterator metering', async function () {
        const activation = runtime.APPLY_LENGTH_METER_ACTIVATION;
        const saved = activation.regtest;
        // The legacy reference is testnet one second before both its apply-length and
        // iterator/Set meter instants, where neither rule is armed yet.
        const legacy = { blockContext: { ...LATE, timestamp: Math.min(activation.testnet,
            runtime.ITER_SET_METER_ACTIVATION.testnet) - 1 } };
        activation.regtest = null;
        try {
            const applyBody = `${APPLY_ARR}Math.max.apply(null,a);return 1;`;
            const sparseBody = `var a=new Array(${K});var cb=function(){return false;};a.some(cb);return 1;`;
            const iterBody = `${ARR}a.values().toArray();return 1;`;
            // Regtest also arms the allocation meter, which prices building the array and the
            // source; the call itself is compared, as its cost over the same body without it.
            const paid = async (body, network, extra) =>
                (await run(body, network, extra)).gasUsed - (network === 'regtest' ? sourceGas(wrap(body)) : 0);
            const callGas = async (body, base, network, extra) =>
                await paid(body, network, extra) - await paid(base, network, extra);
            const applyBase = `${APPLY_ARR}return 1;`;
            const sparseBase = `var a=new Array(${K});var cb=function(){return false;};return 1;`;
            const applyRegtest = await callGas(applyBody, applyBase, 'regtest', { gasCeiling: undefined });
            const applyLegacy = await callGas(applyBody, applyBase, 'testnet', legacy);
            const sparseRegtest = await callGas(sparseBody, sparseBase, 'regtest', { gasCeiling: undefined });
            const sparseLegacy = await callGas(sparseBody, sparseBase, 'testnet', legacy);
            const iterRegtest = await run(iterBody, 'regtest', { gasCeiling: undefined });
            const iterLegacy = await run(iterBody, 'testnet', legacy);
            assert.ok(applyLegacy > 0 && sparseLegacy > 0, `${applyLegacy} ${sparseLegacy}`);
            assert.strictEqual(applyRegtest, applyLegacy,
                'apply must follow its own disabled gate');
            assert.strictEqual(sparseRegtest, sparseLegacy,
                'sparse callbacks must follow the shared disabled gate');
            assert.ok(iterRegtest.gasUsed >= iterLegacy.gasUsed + K - 10,
                'iterator metering must remain controlled by ITER_SET_METER');
        } finally {
            activation.regtest = saved;
        }
    });
}

(XChainVM ? describe : describe.skip)('Function.prototype.apply length metering gate', function () {
    this.timeout(120000);

    let vm;
    beforeEach(function () { vm = createVM({ gasCeiling: 1000000, maxCpuTimeMs: WALL_MS }); vm.beginBlock(); });
    afterEach(function () { if (vm && vm.endBlock) vm.endBlock(); });

    const run = (body, network, extra) => execute(vm, wrap(body), {
        method: 'default', network, blockContext: LATE, ...extra,
    });

    for (const [id, call] of [
        ['Function apply', 'f.apply(null,a)'],
        ['Math.max apply', 'Math.max.apply(null,a)'],
    ]) {
        it(`${id}: a hostile loop ends in out_of_gas well under the wall`, async function () {
            const setup = id === 'Function apply' ? `${APPLY_ARR}function f(){return arguments.length;}` : APPLY_ARR;
            const t0 = Date.now();
            const r = await run(`${setup}var t=0;for(;;){t+=${call};}`, 'regtest');
            assert.strictEqual(r.success, false, id);
            assert.match(r.error, /^out_of_gas:/, `${id}: ${r.error}`);
            assert.ok(Date.now() - t0 < WALL_MS, id);
        });
    }

    it('apply is charged by argument-list length only on an armed network', async function () {
        const body = `${APPLY_ARR}Math.max.apply(null,a);return 1;`;
        const armed = await run(body, 'regtest', { gasCeiling: undefined });
        // Testnet one second before its armed instant; mainnet runs the meter from genesis.
        const unarmed = await run(body, 'testnet',
            { blockContext: { ...LATE, timestamp: runtime.APPLY_LENGTH_METER_ACTIVATION.testnet - 1 } });
        assert.strictEqual(armed.success, true, armed.error);
        assert.ok(armed.gasUsed >= unarmed.gasUsed + APPLY_K - 10,
            `${armed.gasUsed} vs ${unarmed.gasUsed}`);
    });

    it('unknown and pre-arm testnet blocks retain the legacy flat charge; mainnet and armed testnet meter', async function () {
        const body = `${APPLY_ARR}Math.max.apply(null,a);return 1;`;
        // One second before the armed testnet instant still runs the legacy rule.
        const early = { blockContext: { ...LATE, timestamp: runtime.APPLY_LENGTH_METER_ACTIVATION.testnet - 1 } };
        const gas = {};
        for (const [network, extra] of [['testnet', early], [undefined], ['unknown']]) {
            const r = await run(body, network, extra);
            assert.strictEqual(r.success, true, `${network}: ${r.error}`);
            gas[String(network)] = r.gasUsed;
        }
        assert.strictEqual(gas.undefined, gas.unknown);
        const armedTestnet = await run(body, 'testnet', { gasCeiling: undefined });
        assert.ok(armedTestnet.gasUsed >= gas.testnet + APPLY_K - 10, `${armedTestnet.gasUsed} vs ${gas.testnet}`);
        const mainnet = await run(body, 'mainnet', { gasCeiling: undefined });
        assert.ok(mainnet.gasUsed >= gas.testnet + APPLY_K - 10, `mainnet ${mainnet.gasUsed} vs ${gas.testnet}`);
    });

    registerGateIsolationTest(run);
});
