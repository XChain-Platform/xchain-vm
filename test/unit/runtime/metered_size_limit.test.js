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
 * A contract no node can compile once metered ends with one fixed result.
 *
 * Below the activation the same contract passes the deploy lint and then halts every
 * run, so one deploy would stop the chain. The bound is the engine's own: text just
 * under it still runs, and text just over it is what the engine refuses.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const G = require('../../helpers/metered_growth.js');
const { sourceGas } = require('../../../src/metering/source_price.js');
const { loadVm } = require('../../helpers/size_limit_vm.js');

const GAS_SCHEDULE = {
    VM_COMPUTATION: 1, VM_STATE_READ: 100, VM_STATE_WRITE: 200, VM_STATE_DELETE: 100, VM_ORACLE_READ: 100,
    VM_CROSSCHAIN_READ: 100, VM_ATTEST_REQUEST: 5000, VM_EMISSION: 500, VM_XCALL_REQUEST: 2000, VM_XCALL_CALLBACK: 20000,
};
const REFUSED = 'error: contract too large to run once metered';
const ENGINE_REFUSED = 'error: Code generation from strings disallowed for this context';

function runner(VM, network, limits, height = 982199) {
    const vm = new VM({ execution: 'in-process', gasSchedule: GAS_SCHEDULE, gasCeiling: 1000000, limits });
    const ctx = { state: {}, method: 'default', params: [], caller: 'a', contractAddress: 'C:BTC:1', contractIndex: 1,
        network, blockContext: { height, timestamp: 1900000000, hash: 'ab' } };
    return { vm, run: (code) => vm.execute({ ...ctx, code }), manifest: (code) => vm.readManifest(code, ctx) };
}

// The longest source of this shape whose metered text the bound lets through, and the next one up.
function edge(vm, unit) {
    const text = (n) => G.wrap('function f(){'.repeat(8) + 'a<b;' + unit.repeat(n) + '}'.repeat(8));
    const { maxMeteredChars } = require('../../../src/metering/size_limit.js');
    const size = (n) => vm.getMeteredCode(text(n), true, true, true, undefined, true, true, false).length;
    let lo = 0, hi = 2000;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (size(mid) <= maxMeteredChars(8)) lo = mid; else hi = mid - 1;
    }
    return [text(lo), text(lo + 1)];
}

describe('metered size limit', function () {
    this.timeout(60000);

    for (const name of ['ARROWS_232', 'ARROWS_1105', 'FUNCTIONS_4K', 'FUNCTIONS_16K', 'FUNCTIONS_64K']) {
        it(name + ' passes the lint and ends with the fixed result under the 8 MB limit', async function () {
            const { vm, run } = runner(loadVm(true), 'mainnet');
            assert.deepStrictEqual(vm.validateSyntax(G[name]), { valid: true });
            const first = await run(G[name]);
            assert.strictEqual(first.success, false);
            assert.strictEqual(first.error, REFUSED);
            assert.ok(first.gasUsed > 0 && first.gasUsed < 1000, 'gas ' + first.gasUsed);
            assert.deepStrictEqual(await run(G[name]), first, 'a repeated run must settle the same');
        });
    }

    // Only metered here: compiling it would abort this process.
    it('the source that aborts its worker is refused before it is compiled', function () {
        const { vm } = runner(loadVm(true), 'mainnet');
        const { maxMeteredChars } = require('../../../src/metering/size_limit.js');
        assert.deepStrictEqual(vm.validateSyntax(G.ABORTS_WORKER), { valid: true });
        const meter = () => vm.getMeteredCode(G.ABORTS_WORKER, true, true, true, undefined, true, true, false, false, maxMeteredChars(8));
        assert.throws(meter, { name: 'MeteredSizeError' });
        assert.throws(meter, { name: 'MeteredSizeError' }, 'an oversize text must never be served from the cache');
    });

    it('regtest runs the rule from genesis, on the text left once the allocation meter has priced it', async function () {
        const { run } = runner(loadVm(false), 'regtest');
        for (const long of [G.FUNCTIONS_64K, G.FUNCTIONS_16K, G.ARROWS_1105]) assert.strictEqual((await run(long)).error, REFUSED);
        assert.match((await run(G.FUNCTIONS_4K)).error, /^out_of_gas/, 'the text no call can pay for is left out');
        assert.strictEqual((await run(G.ARROWS_270)).success, true, 'the larger heap compiles this one');
    });

    it('takes a source exactly at the allocation meter limit and refuses one character more', async function () {
        const { ALLOCATION_METERED_CHARS } = require('../../../src/metering/size_limit.js');
        const { vm, run, manifest } = runner(loadVm(false), 'regtest');
        const size = (code) => vm.getMeteredCode(code, true, true, true, undefined, true, true, true, true).length;
        const [at, over] = G.edge(size, ALLOCATION_METERED_CHARS);
        assert.deepStrictEqual([size(at), size(over)], [ALLOCATION_METERED_CHARS, ALLOCATION_METERED_CHARS + 1]);
        assert.ok(Buffer.byteLength(over) <= 65536, 'the source must be deployable');
        assert.deepStrictEqual(vm.validateSyntax(over), { valid: true });
        assert.match((await run(at)).error, /^out_of_gas/, 'the engine compiles it and gas ends it');
        const refused = await run(over);
        assert.strictEqual(refused.error, REFUSED);
        const price = sourceGas(over), rest = refused.gasUsed - price;
        assert.ok(rest > 0 && rest < 1000, 'gas ' + refused.gasUsed);
        assert.deepStrictEqual(await manifest(over), { success: false, manifest: null, error: REFUSED, sourceGas: price });
        // A text no longer than a call can pay for, but long once its control characters are written out.
        const [paid, long] = G.edge(size, ALLOCATION_METERED_CHARS, G.CONTROLS, 20);
        const ran = await run(paid);
        assert.deepStrictEqual([ran.success, ran.returnValue, ran.error], [true, '1', null]);
        assert.strictEqual((await run(long)).error, REFUSED);
    });

});

describe('metered size limit', function () {
    this.timeout(60000);

    it('a chain below the activation keeps the text and compiled form of a big contract like any other', async function () {
        const { vm, run } = runner(loadVm(false), 'mainnet', { maxMemory: 64 });
        vm.beginBlock();
        const small = G.wrap('');
        assert.strictEqual((await run(small)).success, true);
        assert.deepStrictEqual([vm._meteredCache.size, vm._blockCache.size], [1, 1]);
        const first = await run(G.ARROWS_1105);
        assert.strictEqual(first.success, true, first.error);
        assert.deepStrictEqual(await run(G.ARROWS_1105), first);
        assert.deepStrictEqual([vm._meteredCache.size, vm._blockCache.size], [2, 2]);
        vm.endBlock();
    });

    it('the deploy-time manifest read reports it as unreadable instead of throwing', async function () {
        const { manifest } = runner(loadVm(true), 'mainnet');
        assert.deepStrictEqual(await manifest(G.ARROWS_232), { success: false, manifest: null, error: REFUSED });
    });

    it('a chain below the activation keeps the historical halt', async function () {
        const { run } = runner(loadVm(false), 'mainnet');
        await assert.rejects(run(G.ARROWS_232), (e) => e.code === 'EXECUTOR_UNAVAILABLE');
    });

    for (const [label, unit] of [['plain', ';'], ['escaped', "'\\\\\"\"';"], ['two-byte', "'\u0416';"]]) {
        it('the bound is where the engine stops compiling: ' + label, async function () {
            const armed = runner(loadVm(true), 'mainnet');
            const unarmed = runner(loadVm(false), 'mainnet');
            const [under, over] = edge(armed.vm, unit);
            const ran = await unarmed.run(under);
            assert.strictEqual(ran.success, true, ran.error);
            assert.deepStrictEqual(await armed.run(under), ran);
            const refused = await unarmed.run(over);
            assert.strictEqual(refused.error, ENGINE_REFUSED);
            assert.deepStrictEqual(await armed.run(over), { ...refused, error: REFUSED }, 'only the text of the error may differ');
        });
    }
});
