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
 * Large metered text and compiled data: kept as before where no engine rule is on, and
 * under one held to the size limit and compiled from source.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const { GAS_SCHEDULE, GAS_CEILING, LIMITS, BASE } = require('../../integration/process_executor.test/support/executor_setup.js');
const G = require('../../helpers/metered_growth.js');
const { loadVm } = require('../../helpers/size_limit_vm.js');

const FLAGS = [true, true, true, undefined, true, true, true, true];
const large = (id) => 'var ID=' + id + ';' + G.nested('()=>{', '}', 20, ';', 1105);
const makeVm = (armed) => new (loadVm(armed))({ gasSchedule: GAS_SCHEDULE, gasCeiling: GAS_CEILING, limits: { ...LIMITS }, execution: 'in-process' });

// Whether each compile of a contract was handed compiled data, and whether it made some.
async function compiles(vm) {
    const seen = [], compile = vm.isolateManager.compileScript;
    vm.isolateManager.compileScript = function (isolate, code, cachedData) {
        const script = compile.apply(this, arguments);
        if (code.includes('MARKED')) seen.push([!!cachedData, !!script.cachedData]);
        return script;
    };
    const run = async (id) => assert.strictEqual((await vm.execute({ ...BASE, network: 'mainnet',
        code: 'module.exports=function(){return "MARKED ' + id + '";};' })).success, true);
    await run(1);
    vm.beginBlock();
    await run(1);
    await run(1);
    vm.limits.maxBlockCacheSize = 1;
    await run(2);
    vm.endBlock();
    vm.beginBlock();
    await run(1);
    vm.endBlock();
    return seen;
}

describe('large metered text', function () {
    this.timeout(60000);

    it('is kept like any other where no engine rule is on', function () {
        const vm = makeVm(false);
        const first = vm.getMeteredCode(large(1), ...FLAGS);
        assert.ok(first.length > 1024 * 1024);
        const other = vm.getMeteredCode(large(2), ...FLAGS);
        assert.deepStrictEqual([...vm._meteredCache.values()], [first, other]);
        assert.strictEqual(vm._boundedText.size, 0);
    });

    it('holds a kept text to the limit of the run that asks for it', function () {
        const vm = makeVm(true);
        const { length } = vm.getMeteredCode(large(1), ...FLAGS, undefined, true);
        assert.strictEqual(vm._boundedText.size, 1);
        assert.throws(() => vm.getMeteredCode(large(1), ...FLAGS, length - 1, true), { name: 'MeteredSizeError' });
        assert.strictEqual(vm.getMeteredCode(large(1), ...FLAGS, length, true).length, length);
    });
});

describe('compiled contracts', function () {
    this.timeout(60000);

    it('are reused within a block where no engine rule is on', async function () {
        assert.deepStrictEqual(await compiles(makeVm(false)), [[false, true], [false, true], [true, false], [false, true], [false, true]],
            'outside a block, first, repeated, full cache, next block');
    });

    it('are compiled from source on every call under an engine rule', async function () {
        const vm = makeVm(true);
        assert.deepStrictEqual(await compiles(vm), Array(5).fill([false, false]));
    });
});
