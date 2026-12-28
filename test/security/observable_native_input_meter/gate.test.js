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
 **********************************************************************
 * Observable native-input metering.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const { createVM, execute, XChainVM } = require('../../fuzz/helpers/harness.js');
const {
    OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION,
    isObservableNativeInputMeterActive,
} = require('../../../src/index/height_gates/observable_native_input_meter.js');
const { HARNESS_SOURCE } = require('../../../src/index/runtime/harness_source.js');
const select = require('../../../src/index/armed_harness/select.js');
const { isAllocationMeterActive } = require('../../../src/index/height_gates/allocation_meter.js');

const LATE = { height: 100, timestamp: 4000000000, hash: 'abc123' };
const TESTNET_ARMED = 1796644800;
const wrap = (body) => `module.exports = function() { ${body} };`;
// The allocation meter stays armed in both arms of pair(): it converts a split
// receiver once itself and charges result slots, so some legacy outcomes move.
const ALLOCATION_ON = isAllocationMeterActive('regtest', 'BTC', LATE.height);

async function run(body) {
    const vm = createVM({ gasCeiling: 1000000, maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try {
        return await execute(vm, wrap(body), {
            method: 'default', network: 'regtest', blockContext: LATE,
        });
    } finally { if (vm.endBlock) vm.endBlock(); }
}

async function pair(body) {
    const armed = await run(body);
    const saved = OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION.regtest;
    OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION.regtest = null;
    try { return { armed, legacy: await run(body) }; }
    finally { OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION.regtest = saved; }
}

describe('observable native-input meter activation', function () {
    it('is sealed and armed at each network instant', function () {
        assert.deepStrictEqual(OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION, {
            mainnet: 0, testnet: TESTNET_ARMED, regtest: 0,
        });
        assert.strictEqual(Object.isSealed(OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION), true);
        assert.strictEqual(XChainVM.OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION,
            OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION);
        assert.strictEqual(XChainVM.isObservableNativeInputMeterActive,
            isObservableNativeInputMeterActive);
        assert.strictEqual(isObservableNativeInputMeterActive('regtest', 0), true);
        assert.strictEqual(isObservableNativeInputMeterActive('mainnet', 0), true);
        assert.strictEqual(isObservableNativeInputMeterActive('testnet', TESTNET_ARMED - 1), false);
        assert.strictEqual(isObservableNativeInputMeterActive('testnet', TESTNET_ARMED), true);
        for (const network of ['unknown', undefined])
            assert.strictEqual(isObservableNativeInputMeterActive(network, LATE.timestamp), false);
    });

    it('keeps the unarmed harness byte-identical', function () {
        assert.strictEqual(select.harnessSourceFor(select.harnessMask({})), HARNESS_SOURCE);
        const rule = select.RULES.find(({ LABEL }) => LABEL === 'observable native input meter');
        assert.ok(rule);
        const source = select.harnessSourceFor(1 << select.RULES.indexOf(rule));
        assert.ok(source.includes('function __oniStableLength'));
    });
});

(XChainVM ? describe : describe.skip)('observable native-input meter String family', function () {
    this.timeout(60000);

    it('String natives process the same receiver value that was charged', async function () {
        const body = "var calls=0,o={toString:function(){calls++;return calls===1?'abc':'';}};" +
            "var value=String.prototype.split.call(o,'');return [calls,value.join('')];";
        const { armed, legacy } = await pair(body);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(legacy.success, true, legacy.error);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), [1, 'abc']);
        assert.deepStrictEqual(JSON.parse(legacy.returnValue), ALLOCATION_ON ? [1, 'abc'] : [2, '']);
    });

    it('ToNumber for repeat count runs once and supplies the native value', async function () {
        const body = "var calls=0,n={valueOf:function(){calls++;return calls===1?0:3;}};" +
            "var value=String.prototype.repeat.call('x',n);return [calls,value];";
        const { armed, legacy } = await pair(body);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(legacy.success, true, legacy.error);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), [1, '']);
        assert.deepStrictEqual(JSON.parse(legacy.returnValue), [2, 'xxx']);
    });

    it('ToNumber for iterator drop runs once and supplies the native value', async function () {
        const body = "var calls=0,n={valueOf:function(){calls++;return calls===1?0:2;}};" +
            "var value=[1,2,3].values().drop(n).toArray();return [calls,value.length];";
        const { armed, legacy } = await pair(body);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(legacy.success, true, legacy.error);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), [1, 3]);
        assert.deepStrictEqual(JSON.parse(legacy.returnValue), [2, 1]);
    });
});

(XChainVM ? describe : describe.skip)('observable native-input meter constructor sweep', function () {
    this.timeout(60000);

    for (const [name, body] of [
        ['Array.from length', 'var reads=0,o={get length(){return ++reads;}};Array.from(o);return reads;'],
        ['TypedArray length', 'var reads=0,o={get length(){return ++reads;}};new Uint8Array(o);return reads;'],
        ['Array.from size', "var reads=0,o={get size(){return ++reads;},[Symbol.iterator]:function(){return [1].values();}};Array.from(o);return reads;"],
        ['Set size', "var reads=0,o={get size(){return ++reads;},[Symbol.iterator]:function(){return [1].values();}};new Set(o);return reads;"],
    ]) {
        it(`${name} rejects a growing sizing property, or reads it once`, async function () {
            const { armed, legacy } = await pair(body);
            // The allocation meter reads a size once, or not at all, and builds from that.
            for (const r of ALLOCATION_ON ? [armed, legacy] : []) {
                assert.strictEqual(r.success, true, r.error);
                assert.ok(Number(r.returnValue) <= 1, name + ' ' + r.returnValue);
            }
            if (ALLOCATION_ON) return;
            assert.strictEqual(armed.success, false, name);
            assert.match(armed.error, /^out_of_gas:/, armed.error);
            assert.strictEqual(legacy.success, true, legacy.error);
            assert.ok(Number(legacy.returnValue) >= 2, legacy.returnValue);
        });
    }
});

(XChainVM ? describe : describe.skip)('observable native-input meter Array family', function () {
    this.timeout(60000);

    for (const [name, call] of [
        ['scan', 'Array.prototype.indexOf.call(o,1)'],
        ['sparse callback', 'Array.prototype.forEach.call(o,function(){})'],
    ]) {
        it(`${name} rejects an observable length before native work`, async function () {
            const body = `var reads=0,o={get length(){reads++;return reads;}};${call};return reads;`;
            const { armed, legacy } = await pair(body);
            assert.strictEqual(armed.success, false, name);
            assert.match(armed.error, /^out_of_gas:/, armed.error);
            assert.strictEqual(legacy.success, true, legacy.error);
            assert.ok(Number(legacy.returnValue) >= 1, legacy.returnValue);
        });
    }
});

// Register one charge-order case per native walk that reads elements by index.
function registerChargeOrderCases() {
    // A data length with an inherited element getter at index 0: the getter burns
    // gas only if the native walk starts before the length is charged, so a charge
    // placed first reports the same gas used whether or not the getter burns. The
    // getter is inherited so the depth guard, which reads own values, skips it.
    const burn = (k) => 'var o={length:2000000};' +
        `Object.setPrototypeOf(o,{get 0(){for(var i=0;i<${k};i++){}return 1;}});`;
    const holey = (k) => 'var a=[];a[1999999]=0;' +
        `Object.setPrototypeOf(a,{__proto__:Array.prototype,get 0(){for(var i=0;i<${k};i++){}return 1;}});`;
    for (const [name, setup, call, legacyCharges] of [
        ['sparse forEach on a data length', burn, 'Array.prototype.forEach.call(o,function(){})', true],
        ['sparse some on a holey array', holey, 'a.some(function(){return false;})', true],
        ['join on a data length', burn, "Array.prototype.join.call(o,'')", false],
        ['flat on a data length', burn, 'Array.prototype.flat.call(o)', false],
    ]) {
        it(`${name} charges before the native walk`, async function () {
            const quiet = await pair(`${setup(0)}${call};return 1;`);
            const loud = await pair(`${setup(3000)}${call};return 1;`);
            for (const r of [quiet.armed, loud.armed]) {
                assert.strictEqual(r.success, false, name);
                assert.match(r.error, /^out_of_gas:/, r.error);
            }
            assert.strictEqual(loud.armed.error, quiet.armed.error);
            if (legacyCharges) {
                assert.strictEqual(loud.legacy.success, false, name);
                assert.notStrictEqual(loud.legacy.error, quiet.legacy.error);
            } else if (ALLOCATION_ON) {
                // Armed alone, the allocation meter pays for each element join converts
                // or flat visits, so the two million elements run out of gas there too.
                assert.strictEqual(loud.legacy.success, false, name);
                assert.match(loud.legacy.error, /^out_of_gas:/, loud.legacy.error);
            } else {
                assert.strictEqual(loud.legacy.success, true, loud.legacy.error);
            }
        });
    }
}

(XChainVM ? describe : describe.skip)('observable native-input meter charge order', function () {
    this.timeout(60000);

    registerChargeOrderCases();

    it('join and flat on a plain data length are charged before the walk', async function () {
        for (const call of ["Array.prototype.join.call({length:2000000},'')", 'Array.prototype.flat.call({length:2000000})']) {
            const { armed, legacy } = await pair(`${call};return 1;`);
            assert.strictEqual(armed.success, false, call);
            assert.match(armed.error, /^out_of_gas:/, armed.error);
            if (ALLOCATION_ON) assert.match(String(legacy.error), /^out_of_gas:/, call);
            else assert.strictEqual(legacy.success, true, legacy.error);
        }
    });

    it('join and flat on a real Array cost the same gas armed and unarmed', async function () {
        const body = "var s=0;for(var i=0;i<20;i++){s+=['ab','c','d'].join('').length+[[1],[2,3],4].flat().length;}" +
            'return [s,Array.prototype.join.call([1,2],"-"),[[1,[2]],3].flat(2).length];';
        const { armed, legacy } = await pair(body);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(legacy.success, true, legacy.error);
        assert.strictEqual(armed.returnValue, legacy.returnValue);
        assert.strictEqual(armed.gasUsed, legacy.gasUsed);
    });

    // A holey real Array skips the precharge; the depth guard prices its width
    // before the walk, so it still runs out of gas before native work.
    it('join and flat on a holey real Array run out of gas before the walk', async function () {
        for (const call of ["a.join('')", 'a.flat()']) {
            const { armed, legacy } = await pair(`var a=[];a.length=2000000;${call};return 1;`);
            assert.strictEqual(armed.success, false, call);
            assert.match(armed.error, /^out_of_gas:/, armed.error);
            assert.strictEqual(armed.error, legacy.error);
        }
    });
});

(XChainVM ? describe : describe.skip)('observable native-input meter sort join flat family', function () {
    this.timeout(60000);

    for (const [name, call] of [
        ['sort', 'Array.prototype.sort.call(o)'],
        ['join', "Array.prototype.join.call(o,'')"],
        ['flat', 'Array.prototype.flat.call(o)'],
    ]) {
        it(`${name} rejects a growing length before its native walk`, async function () {
            const body = `var reads=0,o={0:'a',get length(){return ++reads;}};${call};return reads;`;
            const { armed, legacy } = await pair(body);
            assert.strictEqual(armed.success, false, name);
            assert.match(armed.error, /^out_of_gas:/, armed.error);
            assert.strictEqual(legacy.success, true, legacy.error);
            assert.ok(Number(legacy.returnValue) >= 1, legacy.returnValue);
        });
    }
});

(XChainVM ? describe : describe.skip)('observable native-input meter TypedArray family', function () {
    this.timeout(60000);

    it('charges the internal length instead of a growing shadow getter', async function () {
        const body = "var reads=0,t=new Uint8Array(3);" +
            "Object.setPrototypeOf(t,{get length(){return ++reads;}});" +
            "var value=Uint8Array.prototype.indexOf.call(t,9);return [reads,value];";
        const { armed, legacy } = await pair(body);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(legacy.success, true, legacy.error);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), [0, -1]);
        assert.deepStrictEqual(JSON.parse(legacy.returnValue), [1, -1]);
    });

    // Generic Array methods read the length property, not the internal length,
    // so a shadow getter on a typed receiver must not be priced at the internal 1.
    const SHADOW = 'var t=new Uint8Array(1);Object.setPrototypeOf(t,{get length(){return 2000000;}});';
    for (const [name, call, legacyCompletes] of [
        ['forEach', 'Array.prototype.forEach.call(t,function(){})', false],
        ['every', 'Array.prototype.every.call(t,function(){return true;})', false],
        ['indexOf', 'Array.prototype.indexOf.call(t,7)', false],
        ['includes', 'Array.prototype.includes.call(t,7)', false],
        ['lastIndexOf', 'Array.prototype.lastIndexOf.call(t,7)', false],
        ['sort', 'Array.prototype.sort.call(t)', false],
        ['Array.from', 'Array.from(t)', false],
        ['join', "Array.prototype.join.call(t,'')", true],
        ['flat', 'Array.prototype.flat.call(t)', true],
    ]) {
        it(`generic ${name} on a typed receiver charges its shadow length`, async function () {
            const { armed, legacy } = await pair(`${SHADOW}${call};return 1;`);
            assert.strictEqual(armed.success, false, name);
            assert.match(armed.error, /^out_of_gas:/, armed.error);
            // Armed alone, the allocation meter pays for each element join converts or
            // flat visits, so the shadow length runs out of gas there too.
            assert.strictEqual(legacy.success, legacyCompletes && !ALLOCATION_ON, legacy.error);
        });
    }

    it('generic methods on an ordinary typed receiver use its internal length', async function () {
        const body = "var t=new Uint8Array(3);t[1]=5;return [Array.prototype.indexOf.call(t,5)," +
            "Array.from(t).length,Array.prototype.join.call(t,'-'),new Uint8Array(t).length,new Set(t).size];";
        const { armed, legacy } = await pair(body);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(legacy.success, true, legacy.error);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), [1, 3, '0-5-0', 3, 2]);
        assert.strictEqual(armed.returnValue, legacy.returnValue);
    });

    it('a typed view keeps its byteOffset and length arguments', async function () {
        const body = 'var b=new ArrayBuffer(8);b.length=8;var v=new Uint8Array(b,4,2);return [v.length,v.byteOffset];';
        const { armed, legacy } = await pair(body);
        assert.strictEqual(armed.success, true, armed.error);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), [2, 4]);
        assert.strictEqual(armed.returnValue, legacy.returnValue);
    });
});

(XChainVM ? describe : describe.skip)('observable native-input meter iterator lookup', function () {
    this.timeout(60000);

    // The native looks up Symbol.iterator before it reads the source length, so a
    // getter there can grow the source after the wrapper charged it.
    for (const [name, body, allocates] of [
        ['Array.from', 'var o={length:1,get [Symbol.iterator](){o.length=3000000;return undefined;}};return Array.from(o).length;', true],
        ['Uint8Array', 'var o={length:1,get [Symbol.iterator](){o.length=3000000;return undefined;}};return new Uint8Array(o).length;', true],
        ['Set', 'var a=[1];Object.setPrototypeOf(a,{__proto__:Array.prototype,get [Symbol.iterator](){a.length=300000;' +
            'return Array.prototype.values;}});return new Set(a).size;', true],
    ]) {
        it(`${name} refuses a source resized by its iterator getter`, async function () {
            const { armed, legacy } = await pair(body);
            assert.strictEqual(armed.success, false, name);
            assert.match(armed.error, /^out_of_gas:/, armed.error);
            assert.strictEqual(legacy.success, !(ALLOCATION_ON && allocates), legacy.error);
        });
    }

    // Contract code inside the native (an iterator, a spreadable or element
    // getter) can produce more than the precharge; the excess is charged.
    const BIG = 'var big=new Array(300000);var o={length:0,[Symbol.iterator]:function(){return big.values();}};var k=0;';
    for (const [name, body, legacyCompletes] of [
        ['Array.from iterator', `${BIG}for(var i=0;i<4;i++)k+=Array.from(o).length;return k;`, !ALLOCATION_ON],
        ['Uint8Array iterator', `${BIG}for(var i=0;i<4;i++)k+=new Uint8Array(o).length;return k;`, !ALLOCATION_ON],
        ['Array.from Set prototype', 'var big=new Array(300000),s=new Set([1]),k=0;' +
            'Object.setPrototypeOf(s,{[Symbol.iterator]:function(){return big.values();}});' +
            'for(var i=0;i<4;i++)k+=Array.from(s).length;return k;', false],
        ['concat spreadable getter', 'var b={length:1,0:1,get [Symbol.isConcatSpreadable](){b.length=3000000;return true;}};' +
            'return [].concat(b).length;', !ALLOCATION_ON],
        ['concat element getter', 'var c={length:1,0:1};c[Symbol.isConcatSpreadable]=true;' +
            'var b={length:1,get 0(){c.length=3000000;return 1;}};b[Symbol.isConcatSpreadable]=true;' +
            'return [].concat(b,c).length;', !ALLOCATION_ON],
    ]) {
        it(`${name} charges the result beyond its precharge`, async function () {
            const { armed, legacy } = await pair(body);
            assert.strictEqual(armed.success, false, name);
            assert.match(armed.error, /^out_of_gas:/, armed.error);
            assert.strictEqual(legacy.success, legacyCompletes, legacy.error);
        });
    }
});

(XChainVM ? describe : describe.skip)('observable native-input meter String receivers', function () {
    this.timeout(60000);

    const RX = "var calls=0,o={toString:function(){calls++;return calls===1?'abc':'xyzxyz';}};";
    for (const [name, call, value] of [
        ['replace', "String.prototype.replace.call(o,'b','B')", 'aBc'],
        ['replaceAll', "String.prototype.replaceAll.call(o,'b','B')", 'aBc'],
        ['concat', "String.prototype.concat.call(o,'!')", 'abc!'],
        ['repeat', 'String.prototype.repeat.call(o,2)', 'abcabc'],
    ]) {
        it(`${name} converts its receiver once and processes the charged string`, async function () {
            const { armed, legacy } = await pair(`${RX}var v=${call};return [calls,v];`);
            assert.strictEqual(armed.success, true, armed.error);
            assert.strictEqual(legacy.success, true, legacy.error);
            assert.deepStrictEqual(JSON.parse(armed.returnValue), [1, value]);
            assert.strictEqual(JSON.parse(legacy.returnValue)[0], 2);
        });
    }
});
