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
const { createVM, execute, XChainVM } = require('../../fuzz/helpers/harness.js');

const LENGTH = 8000;
const REGTEST = { network: 'regtest', method: 'default',
    blockContext: { height: 1, timestamp: 4000000000, hash: 'tonumber-harness-sites' } };
// Testnet below the native stack height, so the legacy apply wrapper is the live one.
const TESTNET_LOW = { network: 'testnet', coin: 'BTC', method: 'default',
    blockContext: { height: 1, timestamp: 4000000000, hash: 'tonumber-harness-sites' } };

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
    const legacy = await run(code, false, options || REGTEST);
    const armed = await run(code, true, options || REGTEST);
    assert.strictEqual(legacy.success, true, 'legacy: ' + legacy.error);
    assert.strictEqual(armed.success, true, 'armed: ' + armed.error);
    assert.strictEqual(armed.returnValue, legacy.returnValue);
    return { value: JSON.parse(armed.returnValue), delta: armed.gasUsed - legacy.gasUsed };
}

// A length getter that answers a number to the first read and a long numeric string
// (value 1) to every later one.
const SHIFTING = `var s='0'.repeat(${LENGTH})+'1',reads=0;
    var shifting=function(){reads++;return reads===1?1:s;};
    var once={[Symbol.iterator](){var i=0;return {next(){return i++<1?{value:7,done:false}:{done:true};}};}};`;

(XChainVM ? describe : describe.skip)('ToNumber size meter harness length reads', function () {
    this.timeout(60000);

    it('charges a result length that turns into a string after its type check', async function () {
        const { value, delta } = await sameResult(`${SHIFTING}
            class C{get length(){return shifting();}set length(v){}}
            var r=Array.from.call(C,once);return [r[0],reads];`);
        assert.deepStrictEqual(value, [7, 2]);
        assert.ok(delta >= LENGTH && delta < LENGTH * 2, 'allocation input: ' + delta);
    });

    it('charges a collection result size that turns into a string after its type check', async function () {
        const { value, delta } = await sameResult(`${SHIFTING}
            var get=Object.getOwnPropertyDescriptor(Set.prototype,'size').get;
            Set.prototype.__defineGetter__('size',shifting);var t=new Set(once);
            Set.prototype.__defineGetter__('size',get);return [t.has(7),t.size,reads];`);
        assert.deepStrictEqual(value, [true, 1, 2]);
        assert.ok(delta >= LENGTH && delta < LENGTH * 2, 'collection size: ' + delta);
    });

    it('charges a typed result length that turns into a string after its type check', async function () {
        const { value, delta } = await sameResult(`${SHIFTING}
            var proto=Object.getPrototypeOf(Uint8Array.prototype);var Inner=function(){};
            Inner.prototype=Object.create(proto);Inner.prototype.__defineGetter__('length',shifting);
            Object.setPrototypeOf(Uint8Array.prototype,Inner.prototype);
            var u=new Uint8Array(once);Object.setPrototypeOf(Uint8Array.prototype,proto);return [u[0],reads];`);
        assert.deepStrictEqual(value, [7, 2]);
        assert.ok(delta >= LENGTH && delta < LENGTH * 2, 'typed result: ' + delta);
    });

    it('charges an apply length that turns into a string after its type check', async function () {
        const { value, delta } = await sameResult(`${SHIFTING}
            function f(a){return [arguments.length,a];}
            var args={0:7};args.__defineGetter__('length',shifting);
            return [f.apply(null,args),reads];`, TESTNET_LOW);
        assert.deepStrictEqual(value, [[1, 7], 3]);
        assert.ok(delta >= LENGTH && delta < LENGTH * 2, 'legacy apply: ' + delta);
    });
});

(XChainVM ? describe : describe.skip)('ToNumber size meter arming order', function () {
    // The rule leaves the length reads the observable native input, string receiver,
    // per-element and ToString meters replace to those rules, so no network may arm
    // it before every one of them.
    it('arms on no network before the meters whose length reads it relies on', function () {
        const prerequisites = {
            OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION: XChainVM.OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION,
            STRING_RECEIVER_METER_ACTIVATION: XChainVM.STRING_RECEIVER_METER_ACTIVATION,
            PER_ELEMENT_METER_ACTIVATION: XChainVM.PER_ELEMENT_METER_ACTIVATION,
            TOSTRING_SIZE_METER_ACTIVATION: XChainVM.TOSTRING_SIZE_METER_ACTIVATION,
        };
        for (const [network, gate] of Object.entries(XChainVM.TONUMBER_SIZE_METER_ACTIVATION)) {
            if (!Number.isFinite(gate)) continue;
            for (const [name, table] of Object.entries(prerequisites)) {
                assert.ok(table && Number.isFinite(table[network]) && table[network] <= gate,
                    name + ' must arm on ' + network + ' at or before the ToNumber size meter');
            }
        }
    });
});
