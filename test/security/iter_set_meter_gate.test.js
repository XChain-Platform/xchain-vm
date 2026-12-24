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
 * Native iteration, string and Set algebra metering gate.
 *
 * Iterator helpers (toArray, drop), String isWellFormed/toWellFormed, the Set
 * algebra family do O(n) native work that the AST meter bills at a flat unit per
 * call. The metering is gated per network by ITER_SET_METER_ACTIVATION: regtest runs
 * it from genesis, mainnet and testnet at the instants that table holds. The same
 * gate fails a run whose gas-exhaustion fault was swallowed by an Object.* statics wrapper.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const { createVM, execute, XChainVM } = require('../fuzz/helpers/harness.js');
const { sourceGas } = require('../../src/metering/source_price.js');
const { ALLOCATION_BASE_GAS, ALLOCATION_SLOT_GAS } = require('../../src/metering/allocation_costs.js');

const K = 100000;
const WALL_MS = 30000;
const LATE = { height: 100, timestamp: 4000000000, hash: 'abc123' };
const wrap = (body) => `module.exports = function(xchain) { ${body} };`;

const ARR = `var a=new Array(${K}).fill(7);`;
const VECTORS = {
    'Iterator toArray': `${ARR}var t=0;for(;;){t+=a.values().toArray().length;}`,
    'Iterator drop': `${ARR}var t=0;for(;;){t+=a.values().drop(${K}-1).next().value;}`,
    'String isWellFormed': `var s=String.fromCharCode(0x100).repeat(${K});var t=0;for(;;){if(s.isWellFormed())t++;}`,
    'String toWellFormed': `var s=String.fromCharCode(0xD800).repeat(${K});var t=0;for(;;){t+=s.toWellFormed().length;}`,
    // Under the depth budget the native stack rule holds spread arguments to (armed on regtest).
    'Call spread': `var a=new Array(8000).fill(7);function f(){return arguments.length;}var t=0;for(;;){t+=f(...a);}`,
    'ArrayBuffer resize': `var b=new ArrayBuffer(8,{maxByteLength:${K}});var t=0;for(;;){b.resize(${K});b.resize(0);t++;}`,
    'ArrayBuffer transfer': `var b=new ArrayBuffer(${K});var t=0;for(;;){b=b.transfer();t++;}`,
    'Set union': `var x=new Set(),y=new Set();for(var j=0;j<${K};j++){x.add(j);y.add(j+${K});}var t=0;for(;;){t+=x.union(y).size;}`,
};
const SET_METHODS = ['union', 'intersection', 'difference', 'symmetricDifference',
    'isSubsetOf', 'isSupersetOf', 'isDisjointFrom'];

function registerSwallowedExhaustionTest() {
    it('a swallowed Object.keys gas exhaustion fails the run once active', async function () {
        const small = createVM({ gasCeiling: 5000, maxCpuTimeMs: WALL_MS });
        small.beginBlock();
        try {
            const body = `var a=new Array(3000).fill(1);Object.keys(a);return 5;`;
            const armed = await execute(small, wrap(body), { method: 'default', network: 'regtest', blockContext: LATE });
            assert.strictEqual(armed.success, false);
            assert.match(armed.error, /^out_of_gas:/, armed.error);
            assert.strictEqual(armed.gasUsed, 5000);
            // Testnet one second before its iterator/Set meter instant; mainnet runs it from genesis.
            const preArm = { ...LATE, timestamp: XChainVM.ITER_SET_METER_ACTIVATION.testnet - 1 };
            const legacy = await execute(small, wrap(body), { method: 'default', network: 'testnet', blockContext: preArm });
            const mainnet = await execute(small, wrap(body), { method: 'default', network: 'mainnet', blockContext: LATE });
            assert.strictEqual(mainnet.success, false, 'mainnet fails the swallowed exhaustion from genesis');
            assert.match(mainnet.error, /^out_of_gas:/, mainnet.error);
            assert.strictEqual(mainnet.gasUsed, 5000);
            assert.strictEqual(legacy.success, true, 'pre-activation replay keeps the swallowed fault');
            assert.ok(legacy.gasUsed > 5000, 'the legacy run completed past its ceiling');
        } finally {
            if (small.endBlock) small.endBlock();
        }
    });
}

(XChainVM ? describe : describe.skip)('iterator, string and Set algebra metering gate', function () {
    this.timeout(120000);

    let vm;
    beforeEach(function () { vm = createVM({ gasCeiling: 1000000, maxCpuTimeMs: WALL_MS }); vm.beginBlock(); });
    afterEach(function () { if (vm && vm.endBlock) vm.endBlock(); });

    const on = (code, extra) => execute(vm, wrap(code), { method: 'default', network: 'regtest', blockContext: LATE, ...extra });
    // Legacy reference: testnet one second before its iterator/Set and apply-length meter
    // instants, where neither rule is armed (mainnet runs both from genesis).
    const legacyBlock = () => ({ ...LATE, timestamp: Math.min(XChainVM.ITER_SET_METER_ACTIVATION.testnet,
        XChainVM.APPLY_LENGTH_METER_ACTIVATION.testnet) - 1 });
    const off = (code, extra) => execute(vm, wrap(code), { method: 'default', network: 'testnet', blockContext: legacyBlock(), ...extra });

    for (const id of Object.keys(VECTORS)) {
        it(`${id}: a hostile loop ends in out_of_gas well under the wall`, async function () {
            const t0 = Date.now();
            const r = await on(VECTORS[id]);
            const wall = Date.now() - t0;
            assert.strictEqual(r.success, false, id);
            assert.match(r.error, /^out_of_gas:/, `${id}: ${r.error}`);
            assert.ok(wall < WALL_MS, `${id}: ${wall} ms`);
        });
    }

    it('each Set algebra method is charged by operand size', async function () {
        const setup = `var x=new Set(),y=new Set();for(var j=0;j<2000;j++){x.add(j);y.add(j+1000);}`;
        for (const m of SET_METHODS) {
            const body = `${setup}x.${m}(y);return 1;`;
            const armed = await on(body);
            const unarmed = await off(body);
            assert.strictEqual(armed.success, true, `${m}: ${armed.error}`);
            assert.ok(armed.gasUsed >= unarmed.gasUsed + 4000, `${m}: ${armed.gasUsed} vs ${unarmed.gasUsed}`);
        }
    });

    it('Iterator toArray and drop plus isWellFormed/toWellFormed are charged by size', async function () {
        const bodies = {
            toArray: `${ARR}a.values().toArray();return 1;`,
            drop: `${ARR}a.values().drop(${K - 1}).next();return 1;`,
            isWellFormed: `var s='x'.repeat(${K});s.isWellFormed();return 1;`,
            toWellFormed: `var s='x'.repeat(${K});s.toWellFormed();return 1;`,
        };
        // Regtest also prices building the K-slot array, past the shared VM's ceiling.
        const big = createVM({ gasCeiling: 10000000, maxCpuTimeMs: WALL_MS });
        big.beginBlock();
        try {
            for (const id of Object.keys(bodies)) {
                const armed = await execute(big, wrap(bodies[id]), { method: 'default', network: 'regtest', blockContext: LATE });
                const unarmed = await off(bodies[id]);
                assert.strictEqual(armed.success, true, `${id}: ${armed.error}`);
                assert.ok(armed.gasUsed >= unarmed.gasUsed + K - 10, `${id}: ${armed.gasUsed} vs ${unarmed.gasUsed}`);
            }
        } finally { big.endBlock(); }
    });

    it('unknown networks and pre-arm testnet blocks are unarmed: a single call costs the legacy flat charge; mainnet meters', async function () {
        const body = `${ARR}a.values().toArray();return 1;`;
        const base = `${ARR}return 1;`;
        // Regtest also prices building the K-slot array, past the shared VM's ceiling.
        const big = createVM({ gasCeiling: 10000000, maxCpuTimeMs: WALL_MS });
        big.beginBlock();
        const onBig = (code) => execute(big, wrap(code), { method: 'default', network: 'regtest', blockContext: LATE });
        let armed, armedBase;
        try { armed = await onBig(body); armedBase = await onBig(base); } finally { big.endBlock(); }
        assert.strictEqual(armed.success, true, armed.error);
        // One second before the armed testnet instant still runs the legacy rule.
        const early = { ...LATE, timestamp: XChainVM.ITER_SET_METER_ACTIVATION.testnet - 1 };
        const gas = {};
        for (const network of ['testnet', undefined, 'unknown']) {
            const blockContext = network === 'testnet' ? early : LATE;
            const r = await execute(vm, wrap(body), { method: 'default', network, blockContext });
            gas[String(network)] = r.gasUsed;
            assert.ok(armed.gasUsed >= r.gasUsed + K - 10, String(network));
        }
        assert.strictEqual(gas.undefined, gas.unknown);
        const mainnet = await execute(vm, wrap(body), { method: 'default', network: 'mainnet', blockContext: LATE });
        assert.ok(mainnet.gasUsed >= gas.testnet + K - 10,
            `mainnet runs the meter from genesis: ${mainnet.gasUsed} vs ${gas.testnet}`);
        const armedTestnet = await execute(vm, wrap(body), { method: 'default', network: 'testnet', blockContext: LATE });
        const testnetBase = await execute(vm, wrap(base), { method: 'default', network: 'testnet', blockContext: LATE });
        // The drain costs the same on both, plus, on regtest, the allocation meter's
        // iterator object, one slot for each step of it and each item toArray keeps, and
        // the price of the longer source.
        const sources = sourceGas(wrap(body)) - sourceGas(wrap(base));
        assert.strictEqual(armedTestnet.gasUsed - testnetBase.gasUsed + ALLOCATION_BASE_GAS + (K + 2) * ALLOCATION_SLOT_GAS,
            armed.gasUsed - armedBase.gasUsed - sources, 'testnet past its armed instant meters like regtest');
    });

    it('ArrayBuffer resize, transfer and transferToFixedLength are charged by byte length', async function () {
        const bodies = {
            resize: `var b=new ArrayBuffer(8,{maxByteLength:${K}});b.resize(${K});return b.byteLength;`,
            transfer: `var b=new ArrayBuffer(8);var c=b.transfer(${K});return c.byteLength;`,
            transferToFixedLength: `var b=new ArrayBuffer(8);var c=b.transferToFixedLength(${K});return c.byteLength;`,
        };
        for (const id of Object.keys(bodies)) {
            const armed = await on(bodies[id], { gasCeiling: undefined });
            const unarmed = await off(bodies[id]);
            assert.strictEqual(armed.success, true, `${id}: ${armed.error}`);
            assert.strictEqual(armed.returnValue, String(K), id);
            assert.ok(armed.gasUsed >= unarmed.gasUsed + K - 10, `${id}: ${armed.gasUsed} vs ${unarmed.gasUsed}`);
        }
    });

    it('ArrayBuffer transfer without a length is charged by the source byte length', async function () {
        const body = `var b=new ArrayBuffer(${K});var c=b.transfer();return c.byteLength;`;
        const armed = await on(body, { gasCeiling: undefined });
        const unarmed = await off(body);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(armed.returnValue, String(K));
        assert.ok(armed.gasUsed >= unarmed.gasUsed + K - 10, `${armed.gasUsed} vs ${unarmed.gasUsed}`);
    });

    it('ArrayBuffer resize coerces its argument once and keeps native range errors', async function () {
        const body = `var n=0;var b=new ArrayBuffer(8,{maxByteLength:16});
            b.resize({valueOf:function(){n++;return 12;}});
            var e1='';try{b.resize(17);}catch(e){e1=e.name;}
            var e2='';try{new ArrayBuffer(8).resize(4);}catch(e){e2=e.name;}
            return n+':'+b.byteLength+':'+e1+':'+e2;`;
        const armed = await on(body);
        const unarmed = await off(body);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(JSON.parse(armed.returnValue), '1:12:RangeError:TypeError');
        assert.strictEqual(unarmed.returnValue, armed.returnValue);
    });

    registerSwallowedExhaustionTest();
});
