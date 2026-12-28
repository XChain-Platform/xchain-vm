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
const { ALLOCATION_SLOT_GAS, ERROR_CHARS_PER_GAS } = require('../../../src/metering/allocation_costs.js');
const { createVM, execute, XChainVM } = require('../../fuzz/helpers/harness.js');

const LENGTH = 8000;
const OPTIONS = { network: 'regtest', method: 'default',
    blockContext: { height: 1, timestamp: 1, hash: 'tonumber-native-hooks' } };

async function run(code, armed) {
    const saved = XChainVM.TONUMBER_SIZE_METER_ACTIVATION.regtest;
    XChainVM.TONUMBER_SIZE_METER_ACTIVATION.regtest = armed ? 0 : null;
    const vm = createVM({ gasCeiling: 1000000, maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try { return await execute(vm, code, OPTIONS); }
    finally {
        vm.endBlock();
        XChainVM.TONUMBER_SIZE_METER_ACTIVATION.regtest = saved;
    }
}

// Run one body on both sides of the gate, require the same result, and return the
// armed gas minus the unarmed gas.
async function sameResult(body) {
    const code = `module.exports=function(){${body}};`;
    const legacy = await run(code, false);
    const armed = await run(code, true);
    assert.strictEqual(legacy.success, true, 'legacy: ' + legacy.error);
    assert.strictEqual(armed.success, true, 'armed: ' + armed.error);
    assert.strictEqual(armed.returnValue, legacy.returnValue);
    return { value: JSON.parse(armed.returnValue), delta: armed.gasUsed - legacy.gasUsed };
}

const LONG_ONE = `var s='0'.repeat(${LENGTH})+'1';function f(a){return [arguments.length,a];}`;

(XChainVM ? describe : describe.skip)('ToNumber size meter native stack apply hook', function () {
    this.timeout(60000);

    it('charges a numeric string array-like length passed to apply', async function () {
        const { value, delta } = await sameResult(`${LONG_ONE}return f.apply(null,{length:s,0:7});`);
        assert.deepStrictEqual(value, [1, 7]);
        assert.ok(delta >= LENGTH && delta < LENGTH * 2, 'string length: ' + delta);
    });

    it('charges the string an object array-like length converts to', async function () {
        const { value, delta } = await sameResult(
            `${LONG_ONE}var log=[];var n={valueOf(){log.push('v');return s;}};
            return [f.apply(null,{length:n,0:7}),log];`);
        assert.deepStrictEqual(value, [[1, 7], ['v']]);
        assert.ok(delta >= LENGTH && delta < LENGTH * 2, 'object length: ' + delta);
    });

    it('charges an apply reached through call the same way', async function () {
        const { value, delta } = await sameResult(
            `${LONG_ONE}return [f.apply.call(f,null,{length:s,0:7})];`);
        assert.deepStrictEqual(value, [[1, 7]]);
        assert.ok(delta >= LENGTH && delta < LENGTH * 2, 'call form: ' + delta);
    });

    it('keeps a symbol length a TypeError and a short length uncharged', async function () {
        const { value, delta } = await sameResult(`function f(){return arguments.length;}
            var r=[];try{f.apply(null,{length:Symbol()});}catch(e){r.push(e.name);}
            r.push(f.apply(null,{length:'2'}),f.apply(null,{length:-1}),f.apply(null,[1,2,3]));return r;`);
        assert.deepStrictEqual(value, ['TypeError', 2, 0, 3]);
        // The allocation meter pays five slots for the one string it remembers, and a gas for
        // each few characters of the function an engine TypeError left, here under a thousand.
        assert.ok(delta < 16 + 5 * ALLOCATION_SLOT_GAS + 1000 / ERROR_CHARS_PER_GAS, 'short lengths: ' + delta);
    });
});
