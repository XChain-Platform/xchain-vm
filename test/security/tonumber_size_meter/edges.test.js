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
// Mainnet arms the ToNumber meter from genesis and leaves the allocation meter unarmed, so
// toggling it here measures this rule alone, as validators run it.
const OPTIONS = { network: 'mainnet', method: 'default',
    blockContext: { height: 1, timestamp: 1, hash: 'tonumber-edges' } };

async function run(code, armed) {
    const saved = XChainVM.TONUMBER_SIZE_METER_ACTIVATION.mainnet;
    XChainVM.TONUMBER_SIZE_METER_ACTIVATION.mainnet = armed ? 0 : null;
    const vm = createVM({ gasCeiling: 1000000, maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try { return await execute(vm, code, OPTIONS); }
    finally {
        vm.endBlock();
        XChainVM.TONUMBER_SIZE_METER_ACTIVATION.mainnet = saved;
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

const SUPER_BASE = `var s='1'.repeat(${LENGTH});class B{get x(){return s;}set x(v){}}`;

(XChainVM ? describe : describe.skip)('ToNumber size meter super members', function () {
    this.timeout(60000);

    it('executes a super-member compound assignment on both sides of the gate', async function () {
        const { value } = await sameResult(`class Base{get x(){return this._x;}set x(v){this._x=v;}}
            class Child extends Base{run(){this._x='5';var result=super.x-=1;return [result,this._x];}}
            return new Child().run();`);
        assert.deepStrictEqual(value, [4, 4]);
    });

    for (const [label, step] of [
        ['named compound assignment', 'return super.x-=0;'],
        ['computed compound assignment', "var k='x';return super[k]*=1;"],
        ['postfix update', 'return super.x++;'],
        ['prefix update', 'return --super.x;'],
    ]) {
        it(label + ' charges the converted string', async function () {
            const { delta } = await sameResult(
                `${SUPER_BASE}class C extends B{run(){${step}}}return new C().run();`);
            assert.ok(delta >= LENGTH && delta < LENGTH * 2, label + ': ' + delta);
        });
    }

    it('keeps key, read, right side and write order for a computed super key', async function () {
        const { value } = await sameResult(`var log=[];
            class B{get x(){log.push('get');return this._x;}set x(v){log.push('set');this._x=v;}}
            class C extends B{run(){this._x='5';var k={toString(){log.push('key');return 'x';}};
                var r=super[(log.push('expr'),k)]-=(log.push('rhs'),1);return [r,this._x,log];}}
            return new C().run();`);
        assert.deepStrictEqual(value, [4, 4, ['expr', 'key', 'get', 'rhs', 'key', 'set']]);
    });

    it('throws before the key expression in a derived constructor before super()', async function () {
        const { value } = await sameResult(`var log=[];class B{}
            class C extends B{constructor(){try{super[(log.push('key'),'x')]-=1;}catch(e){log.push(e.name);}super();}}
            new C();return log;`);
        assert.deepStrictEqual(value, ['ReferenceError']);
    });
});

(XChainVM ? describe : describe.skip)('ToNumber size meter coercion fidelity', function () {
    this.timeout(60000);

    it('treats a null Symbol.toPrimitive as absent', async function () {
        const { value } = await sameResult(`var o={[Symbol.toPrimitive]:null,valueOf(){return 5;}};
            return [+o,o-1,o<6,o==5];`);
        assert.deepStrictEqual(value, [5, 4, true, true]);
    });

    it('never converts an object compared loosely with null or undefined', async function () {
        const { value } = await sameResult(`var log=[],o={valueOf(){log.push('v');return 1;}};
            return [o==null,null==o,o!=undefined,undefined!=o,o==1,log];`);
        assert.deepStrictEqual(value, [false, false, true, true, true, ['v']]);
    });

    it('writes a contract variable that shares the setter parameter name', async function () {
        const { value } = await sameResult("var __tnv='5',__tnw='7';__tnv-=1;__tnw*=2;__tnv++;return [__tnv,__tnw];");
        assert.deepStrictEqual(value, [5, 14]);
    });

    it('keeps the attributes of the replaced global bindings', async function () {
        const { value } = await sameResult(`var g=function(k){var d=Object.getOwnPropertyDescriptor(globalThis,k);
            return [d.writable,d.configurable,d.enumerable].join();};
            return [g('Math'),g('Number'),g('isNaN'),g('isFinite'),Object.isFrozen(Math),Object.keys(Math).length];`);
        assert.deepStrictEqual(value.slice(0, 4), ['true,true,false', 'true,true,false', 'true,true,false', 'true,true,false']);
    });

    it('keeps the length and name of wrapped native methods', async function () {
        const { value } = await sameResult(`function f(x){return x*2;}
            var p=Object.getPrototypeOf(f),d=Object.getOwnPropertyDescriptor(p,'toString');
            return [''.repeat.length,''.padStart.length,''.padEnd.length,
            ArrayBuffer.prototype.resize.length,[].values().drop.length,
            ''.repeat.name,ArrayBuffer.prototype.resize.name,
            String(f)===p.toString.call(f),d.writable,d.configurable,d.enumerable];`);
        assert.deepStrictEqual(value.slice(0, 5), [1, 1, 1, 1, 1]);
        assert.deepStrictEqual(value.slice(7), [true, true, true, false]);
    });

    it('converts the receiver before the count and charges an object count once', async function () {
        const { value, delta } = await sameResult(`var log=[],s='3'.repeat(${LENGTH});
            var t={toString(){log.push('this');return 'x';}};
            var c={valueOf(){log.push('count');return s.length>0?'2':'0';}};
            var big={valueOf(){log.push('big');return '0'.repeat(${LENGTH})+'1';}};
            return [String.prototype.repeat.call(t,c),'y'.repeat(big),log];`);
        assert.deepStrictEqual(value, ['xx', 'y', ['this', 'count', 'big']]);
        assert.ok(delta >= LENGTH && delta < LENGTH * 2, 'object count: ' + delta);
    });
});
