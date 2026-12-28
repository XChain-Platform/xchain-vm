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
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const { createVM, execute, XChainVM } = require('../../fuzz/helpers/harness.js');
const { TOSTRING_SIZE_METER_ACTIVATION } = require('../../../src/index/tostring_size_meter.js');
const { PARSE_ARGUMENT_METER_ACTIVATION } = require('../../../src/index/height_gates/parse_argument_meter.js');
const { ARGUMENT_LENGTH, VECTORS } = require('./helpers/vectors.js');

const CONTEXT = { height: 100, timestamp: 4000000000, hash: 'tostring-size' };
const OPTIONS = { method: 'default', network: 'regtest', blockContext: CONTEXT };
// The allocation meter, armed on regtest only, converts and prices these inputs itself, so
// this rule is read on mainnet for them, where both it and its parse rule are armed too.
const networkFor = (fn) => (['encodeURIComponent', 'encodeURI', 'escape'].includes(fn) ? 'mainnet' : 'regtest');

// Hold the parse argument meter off in every run: armed, it charges a converted
// parseInt or parseFloat argument itself, so this rule would add nothing to it.
async function run(code, network) {
    const saved = PARSE_ARGUMENT_METER_ACTIVATION.regtest;
    PARSE_ARGUMENT_METER_ACTIVATION.regtest = null;
    const vm = createVM({ gasCeiling: 1000000, maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try { return await execute(vm, code, { ...OPTIONS, network: network || 'regtest' }); }
    finally {
        if (vm.endBlock) vm.endBlock();
        PARSE_ARGUMENT_METER_ACTIVATION.regtest = saved;
    }
}

async function runBelowGate(code, network = 'regtest') {
    const saved = TOSTRING_SIZE_METER_ACTIVATION[network];
    TOSTRING_SIZE_METER_ACTIVATION[network] = 9999999999;
    try {
        return await run(code, network);
    } finally {
        TOSTRING_SIZE_METER_ACTIVATION[network] = saved;
    }
}

async function acrossGate(code, network) {
    const armed = await run(code, network);
    const below = await runBelowGate(code, network);
    assert.strictEqual(armed.success, true, 'armed: ' + armed.error);
    assert.strictEqual(below.success, true, 'below the gate: ' + below.error);
    assert.strictEqual(armed.returnValue, below.returnValue);
    return { armed, below };
}

async function assertPadConversion(method) {
    const code = `module.exports=function(){var calls=0,len={valueOf:function(){calls++;return 5;}};
        return ['x'[${JSON.stringify(method)}](len,'y'),calls];};`;
    const armed = await run(code);
    const below = await runBelowGate(code);
    assert.strictEqual(armed.success, true, 'armed: ' + armed.error);
    assert.strictEqual(below.success, true, 'below the gate: ' + below.error);
    assert.deepStrictEqual(JSON.parse(armed.returnValue), [method === 'padStart' ? 'yyyyx' : 'xyyyy', 1]);
    // The allocation meter, on in both runs, converts the length once itself.
    assert.deepStrictEqual(JSON.parse(below.returnValue), [method === 'padStart' ? 'yyyyx' : 'xyyyy', 1]);
}

(XChainVM ? describe : describe.skip)('toString size meter: coercion probe', function () {
    this.timeout(60000);

    for (const fn of [...new Set(VECTORS.map((vector) => vector.fn))]) {
        it(`${fn} charges new String and toString results once`, async function () {
            for (const vector of VECTORS.filter((entry) => entry.fn === fn)) {
                const { armed, below } = await acrossGate(vector.code, networkFor(fn));
                const delta = armed.gasUsed - below.gasUsed;
                if (vector.form === 'primitive') assert.strictEqual(delta, 0, fn);
                else {
                    assert.ok(delta >= ARGUMENT_LENGTH, `${fn} ${vector.form}: ${delta}`);
                    assert.ok(delta < ARGUMENT_LENGTH * 2, `${fn} ${vector.form} charged once: ${delta}`);
                }
            }
        });
    }

    for (const fn of ['decodeURIComponent', 'parseInt']) {
        it(`${fn} runs object conversion exactly once`, async function () {
            const radix = fn === 'parseInt' ? ',10' : '';
            for (const input of [
                'var input={toString:function(){calls++;return s;}};',
                'var input={toString:null,valueOf:function(){calls++;return s;}};',
                'var input=new String(s);input.toString=function(){calls++;return s;};',
            ]) {
                const code = `module.exports=function(){var s=String(5).repeat(${ARGUMENT_LENGTH}),calls=0;${input}` +
                    `var result=${fn}(input${radix});return [typeof result,calls];};`;
                const { armed } = await acrossGate(code);
                assert.deepStrictEqual(JSON.parse(armed.returnValue), [fn === 'parseInt' ? 'number' : 'string', 1]);
            }
        });
    }

    for (const method of ['padStart', 'padEnd']) {
        it(`${method} converts its target length once above the gate`, async function () {
            await assertPadConversion(method);
        });
    }

    it('preserves native constructor rejection above the gate', async function () {
        const code = `module.exports=function(){return ['decodeURIComponent','parseInt','parseFloat'].map(function(name){
            try { new globalThis[name]('5'); return 'accepted'; } catch (e) { return e.name; }
        });};`;
        const armed = await run(code);
        assert.strictEqual(armed.success, true, armed.error);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), ['TypeError', 'TypeError', 'TypeError']);
    });

    it('leaves Symbol rejection to each native global function', async function () {
        const code = `module.exports=function(){return ['decodeURIComponent','parseInt'].map(function(name){
            try { globalThis[name](Symbol('x')); return 'accepted'; } catch (e) { return e.name; }
        });};`;
        const { armed } = await acrossGate(code);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), ['TypeError', 'TypeError']);
    });
});
