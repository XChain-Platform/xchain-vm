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

const LENGTH = 8000;
const REGTEST = { network: 'regtest', method: 'default',
    blockContext: { height: 1, timestamp: 4000000000, hash: 'tonumber-helper-globals' } };
// Testnet above the native stack height and below the allocation meter height. The meter, on
// from genesis on regtest, takes the helpers off the global object.
const TESTNET_HIGH = { network: 'testnet', coin: 'BTC', method: 'default',
    blockContext: { height: 168719, timestamp: 4000000000, hash: 'tonumber-helper-globals' } };
// Testnet below the native stack height, so the legacy array spread helper is the live one.
const TESTNET_LOW = { network: 'testnet', coin: 'BTC', method: 'default',
    blockContext: { height: 1, timestamp: 4000000000, hash: 'tonumber-helper-globals' } };

async function run(code, armed, options) {
    const gate = XChainVM.TONUMBER_SIZE_METER_ACTIVATION;
    const oni = XChainVM.OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION;
    const saved = [gate[options.network], oni[options.network]];
    gate[options.network] = armed ? 0 : null;
    oni[options.network] = 0;
    const vm = createVM({ gasCeiling: 1000000, maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try { return await execute(vm, code, options); }
    finally {
        vm.endBlock();
        gate[options.network] = saved[0];
        oni[options.network] = saved[1];
    }
}

// Run one body on both sides of the gate, require the same result, and return the
// armed gas minus the unarmed gas.
async function sameResult(body, options) {
    const code = `module.exports=function(){${body}};`;
    const legacy = await run(code, false, options || TESTNET_HIGH);
    const armed = await run(code, true, options || TESTNET_HIGH);
    assert.strictEqual(legacy.success, true, 'legacy: ' + legacy.error);
    assert.strictEqual(armed.success, true, 'armed: ' + armed.error);
    assert.strictEqual(armed.returnValue, legacy.returnValue);
    return { value: JSON.parse(armed.returnValue), delta: armed.gasUsed - legacy.gasUsed };
}

// A one-element array-like whose length is a long numeric string, and a lookup of a
// helper global by a name the source never spells out.
const LIST = `var s='0'.repeat(${LENGTH})+'1';var list=function(v){return {length:s,0:v};};
    var helper=function(n){return globalThis['__'+n];};`;

// Each loop over a one-element list converts its length twice.
function assertConversions(delta, count, label) {
    assert.ok(delta >= LENGTH * count && delta < LENGTH * (count + 1), label + ': ' + delta);
}

(XChainVM ? describe : describe.skip)('ToNumber size meter syntax helper globals', function () {
    this.timeout(60000);

    it('charges a template part list length', async function () {
        const { value, delta } = await sameResult(`${LIST}return helper('tmpl')(list('a'));`);
        assert.strictEqual(value, 'a');
        assertConversions(delta, 2, 'template parts');
    });

    it('charges tagged template string and substitution list lengths', async function () {
        const { value, delta } = await sameResult(`${LIST}
            return helper('tmpltag')(function(){return arguments.length;},list('a'),list('a'),list('b'));`);
        assert.strictEqual(value, 2);
        assertConversions(delta, 6, 'tagged template');
    });

    it('charges an array spread segment list length', async function () {
        const { value, delta } = await sameResult(`${LIST}return helper('arrspread')(list(['e',7]));`);
        assert.deepStrictEqual(value, [7]);
        assertConversions(delta, 2, 'native stack spread');
    });

    it('charges the legacy array spread segment list length', async function () {
        const { value, delta } = await sameResult(`${LIST}return helper('arrspread')(list(['e',7]));`,
            TESTNET_LOW);
        assert.deepStrictEqual(value, [7]);
        assertConversions(delta, 2, 'legacy spread');
    });

    it('charges an object spread target list length', async function () {
        const { value, delta } = await sameResult(`${LIST}return helper('objspread')(list(['p',['k',7]]));`);
        assert.deepStrictEqual(value, { k: 7 });
        assertConversions(delta, 2, 'object spread');
    });

    it('leaves transformed template and spread syntax results unchanged', async function () {
        const { value, delta } = await sameResult(`var a=[1,2],o={x:1},t='v';
            var tag=function(c,e){return c.length+':'+e;};
            return [\`p\${t}q\`,[...a,3],{...o,y:2},tag\`m\${t}n\`];`, REGTEST);
        assert.deepStrictEqual(value, ['pvq', [1, 2, 3], { x: 1, y: 2 }, '2:v']);
        assert.strictEqual(delta, 0);
    });
});
