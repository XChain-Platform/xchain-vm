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
 * Under an engine rule the VM's caches stay inside maxCacheBytes, and no size of them
 * changes a result. With no rule on the bound does nothing.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const { XChainVM, GAS_SCHEDULE, GAS_CEILING, LIMITS, BASE } = require('../../integration/process_executor.test/support/executor_setup.js');
const { SizedCache, textBytes } = require('../../../src/index/caches/sized_cache.js');
const { loadVm } = require('../../helpers/size_limit_vm.js');

const MIB = 1024 * 1024;
const makeVm = (maxCacheBytes, execution = 'in-process', VM = XChainVM) => new VM({ gasSchedule: GAS_SCHEDULE,
    gasCeiling: GAS_CEILING, execution, limits: { ...LIMITS, ...(maxCacheBytes === undefined ? {} : { maxCacheBytes }) } });
const ruledVm = (maxCacheBytes) => makeVm(maxCacheBytes, 'in-process', loadVm(true));
const contract = (id, mark = '') => 'module.exports=function(x){var id=' + id + ',s="' + mark + 'k'.repeat(20000) +
    '";x.state.set("n",id);x.log(s.slice(0,3));if(id%5===4)x.revert("no "+id);return s.length+id;};';
const at = (network, height) => ({ ...BASE, network, blockContext: { height, timestamp: 1900000000, hash: 'ab' } });

async function runBlocks(vm, network, blocks, codes, firstHeight = 982198) {
    const results = [];
    for (let block = 0; block < blocks; block++) {
        vm.beginBlock();
        for (const code of codes) results.push(await vm.execute({ ...at(network, firstHeight + block), code }));
        vm.endBlock();
    }
    return results;
}

describe('cache size in bytes', function () {
    this.timeout(60000);

    it('counts two bytes a character for text the engine stores that way', function () {
        assert.deepStrictEqual([textBytes('abc'), textBytes('ab\u00ff'), textBytes('ab\u0416')], [3, 3, 6]);
    });

    it('drops the oldest entries until a new one fits, and leaves out one larger than the cache', function () {
        const cache = new SizedCache(10);
        for (const key of ['a', 'b', 'c']) cache.keep(key, key, 4, 100);
        assert.deepStrictEqual([[...cache.keys()], cache.bytes], [['b', 'c'], 8]);
        cache.keep('b', 'B', 6, 100);
        assert.deepStrictEqual([[...cache], cache.bytes], [[['c', 'c'], ['b', 'B']], 10]);
        cache.keep('d', 'd', 11, 100);
        assert.deepStrictEqual([[...cache.keys()], cache.bytes], [['c', 'b'], 10]);
        cache.keep('e', 'e', 1, 1);
        assert.deepStrictEqual([[...cache.keys()], cache.bytes], [['e'], 1]);
        cache.clear();
        assert.deepStrictEqual([cache.size, cache.bytes], [0, 0]);
    });

    for (const [width, mark] of [['one-byte', ''], ['two-byte', '\u0416']]) {
        it('keeps ' + width + ' metered text inside its share, whatever a block calls', async function () {
            const vm = ruledVm(MIB), codes = Array.from({ length: 60 }, (_, id) => contract(id, mark));
            await runBlocks(vm, 'mainnet', 2, codes);
            const held = [...vm._boundedText.values()].reduce((sum, text) => sum + textBytes(text), 0);
            assert.deepStrictEqual([vm._boundedText.bytes, vm._meteredCache.size, vm._lintVerdictCache.size], [held, 0, 0]);
            assert.ok(held <= MIB && held > MIB * 3 / 4, 'holds ' + held);
        });
    }

    it('keeps every text where no engine rule is on, whatever the bound', async function () {
        const vm = makeVm(0), codes = Array.from({ length: 60 }, (_, id) => contract(id));
        await runBlocks(vm, 'mainnet', 2, codes);
        assert.deepStrictEqual([vm._meteredCache.size, vm._lintVerdictCache.size, vm._boundedText.size, vm._boundedVerdicts.size], [60, 60, 0, 0]);
    });

    it('keeps lint verdicts inside their share, though each can quote a long name', function () {
        const vm = ruledVm(MIB), off = Array(11).fill(undefined), quoting = (id) => 'Math.z' + id + 'z'.repeat(20000) + '(1);';
        for (let id = 0; id < 20; id++) assert.ok(vm.getLintVerdict(quoting(id), true, ...off, true).error.length > 20000);
        const held = [...vm._boundedVerdicts.values()].reduce((sum, { error }) => sum + textBytes(error), 0);
        assert.ok(held > 0 && held <= vm._boundedVerdicts.bytes && vm._boundedVerdicts.bytes <= MIB / 16, 'holds ' + held);
    });

});

describe('cache reuse under an engine rule', function () {
    this.timeout(60000);

    it('meters a contract once while it stays cached, and never keeps or reuses its compiled form', async function () {
        const vm = ruledVm(), compile = vm.isolateManager.compileScript, used = [];
        vm.isolateManager.compileScript = function (isolate, source, cachedData) {
            const script = compile.apply(this, arguments);
            if (source.includes('kkkkkk')) used.push(!!cachedData || !!script.cachedData);
            return script;
        };
        await runBlocks(vm, 'mainnet', 1, [contract(1)]);
        const [text] = vm._boundedText.values();
        await runBlocks(vm, 'mainnet', 2, [contract(1), contract(1)]);
        assert.strictEqual(vm._boundedText.size, 1);
        assert.strictEqual([...vm._boundedText.values()][0], text);
        assert.deepStrictEqual(used, [false, false, false, false, false]);
    });

    it('leaves a contract the same heap on a worker that ran it before', async function () {
        const vm = ruledVm(), dispose = vm.isolateManager.dispose, held = [];
        vm.isolateManager.dispose = function (isolate) {
            if (!isolate.isDisposed) held.push(isolate.getHeapStatisticsSync().used_heap_size);
            return dispose.call(this, isolate);
        };
        await runBlocks(vm, 'mainnet', 1, [contract(0)]);
        held.length = 0;
        await runBlocks(vm, 'mainnet', 2, [contract(1), contract(1)]);
        assert.strictEqual(held.length, 4);
        assert.strictEqual(new Set(held).size, 1, held.join(' '));
    });
});

describe('cache size and results', function () {
    this.timeout(120000);

    for (const network of ['mainnet', 'regtest']) {
        it('a full, a tiny and no cache end every call alike on ' + network, async function () {
            const codes = [0, 1, 4, 1, 0].map((id) => contract(id)).concat(contract(2, '\u0416'), 'module.exports=function(){for(;;){}};', 'module.exports=function(){return missing;};');
            const runs = [];
            for (const bytes of [undefined, 100000, 0]) {
                const vm = makeVm(bytes, 'subprocess');
                try { runs.push(await runBlocks(vm, network, 2, codes)); } finally { await vm.shutdown(); }
            }
            assert.strictEqual(runs[0].filter((result) => result.success).length, 10);
            assert.deepStrictEqual(runs[1], runs[0]);
            assert.deepStrictEqual(runs[2], runs[0]);
        });
    }
});
