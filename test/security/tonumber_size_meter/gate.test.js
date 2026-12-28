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
    blockContext: { height: 1, timestamp: 1, hash: 'tonumber-size' } };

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

async function acrossGate(body) {
    const code = `module.exports=function(){var s='1'.repeat(${LENGTH});${body}};`;
    const legacy = await run(code, false);
    const armed = await run(code, true);
    assert.strictEqual(legacy.success, true, 'legacy: ' + legacy.error);
    assert.strictEqual(armed.success, true, 'armed: ' + armed.error);
    assert.strictEqual(armed.returnValue, legacy.returnValue);
    return armed.gasUsed - legacy.gasUsed;
}

async function assertHarnessCoercionMetered(body, label) {
    const code = `module.exports=function(){var n='0'.repeat(${LENGTH})+'2';${body}};`;
    const legacy = await run(code, false);
    const armed = await run(code, true);
    assert.strictEqual(legacy.success, true, label + ' legacy: ' + legacy.error);
    assert.strictEqual(armed.success, true, label + ' armed: ' + armed.error);
    assert.strictEqual(armed.returnValue, legacy.returnValue, label + ' result');
    assert.ok(armed.gasUsed - legacy.gasUsed >= LENGTH, label + ': ' + (armed.gasUsed - legacy.gasUsed));
}

(XChainVM ? describe : describe.skip)('ToNumber size meter execution', function () {
    this.timeout(60000);

    const vectors = [
        ['unary plus', 'return +s;'], ['unary minus', 'return -s;'],
        ['bitwise not', 'return ~s;'], ['multiply', 'return s*1;'],
        ['subtract', 'return s-0;'], ['divide', 'return s/1;'],
        ['remainder', 'return s%7;'],
        ['bitwise or', 'return s|0;'], ['relational', 'return s<1;'],
        ['loose equality', 'return s==1;'],
        ['identifier assignment', 'var x=s;x-=0;return x;'],
        ['member assignment', 'var o={k:s};o.k*=1;return o.k;'],
        ['identifier update', 'var x=s;return [x++,x];'],
        ['member update', 'var o={k:s};return [--o.k,o.k];'],
        ['Number call', 'return Number(s);'],
        ['Number constructor', 'return Number(new Number(s));'],
        ['isNaN call', 'return isNaN(s);'], ['isFinite call', 'return isFinite(s);'],
        ['Math unary', 'return Math.abs(s);'], ['Math variadic', 'return Math.max(0,s);'],
        ['object operand', 'var o={valueOf:function(){return s;}};return +o;'],
    ];

    for (const [label, body] of vectors) {
        it(label + ' charges the converted string', async function () {
            const delta = await acrossGate(body);
            assert.ok(delta >= LENGTH, label + ': ' + delta);
            assert.ok(delta < LENGTH * 2, label + ' charged once: ' + delta);
        });
    }

    it('does not charge numeric-only comparisons or updates', async function () {
        const delta = await acrossGate('var x=0;for(var i=0;i<1000;i++){x+=i;}return x;');
        assert.strictEqual(delta, 0);
    });

    for (const [label, body] of [
        ['repeat count', "return 'x'.repeat(n);"],
        ['padStart length', "return 'x'.padStart(n,'y');"],
        ['padEnd length', "return 'x'.padEnd(n,'y');"],
        ['sparse array-like length',
            'return Array.prototype.map.call({0:7,1:8,length:n},function(v){return v;});'],
        ['String.raw segment count',
            "return String.raw({raw:{0:'a',1:'b',length:n}},'x');"],
        ['iterator drop count', 'return [1,2,3][Symbol.iterator]().drop(n).next().value;'],
        ['resizable buffer length',
            'var b=new ArrayBuffer(4,{maxByteLength:8});b.resize(n);return b.byteLength;'],
        ['Set-like size',
            'var o={size:n,has:function(){return false;},keys:function(){return [][Symbol.iterator]();}};' +
            'return new Set([1]).union(o).size;'],
    ]) {
        it(label + ' charges a long numeric string in the harness', async function () {
            await assertHarnessCoercionMetered(body, label);
        });
    }
});

(XChainVM ? describe : describe.skip)('ToNumber size meter semantics', function () {
    this.timeout(60000);
    it('preserves conversion order and each observable result', async function () {
        const body = `var calls=0,o={valueOf:function(){calls++;return '5';}};
            var x='5',m={k:'5'};var out=[+o,x++,++m.k,Number(),new Number().valueOf(),
                Number('5'),isNaN('5'),isFinite('5'),Math.abs('-5')];
            return [out,calls,x,m.k,Number.prototype.constructor===Number,new Number('5') instanceof Number];`;
        const code = `module.exports=function(){${body}};`;
        const legacy = await run(code, false);
        const armed = await run(code, true);
        assert.strictEqual(legacy.success, true, legacy.error);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(armed.returnValue, legacy.returnValue);
        assert.deepStrictEqual(JSON.parse(armed.returnValue),
            [[5, 5, 6, 0, 0, 5, false, true, 5], 1, 6, 6, false, true]);
    });

    it('evaluates both binary operands before converting either value', async function () {
        const body = `var log=[],s='9'.repeat(${LENGTH});
            var left={valueOf:function(){log.push('left convert');return s;}};
            function right(){log.push('right expression');return {
                valueOf:function(){log.push('right convert');return '4';}};}
            var result=left-right();return [result,log];`;
        const code = `module.exports=function(){${body}};`;
        const legacy = await run(code, false);
        const armed = await run(code, true);
        assert.strictEqual(legacy.success, true, legacy.error);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(armed.returnValue, legacy.returnValue);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), [null,
            ['right expression', 'left convert', 'right convert']]);
        assert.ok(armed.gasUsed - legacy.gasUsed >= LENGTH);
    });

    it('reads a member before the compound right side and writes once', async function () {
        const body = `var log=[],stored='9',o={get k(){log.push('get');return stored;},
            set k(v){log.push('set');stored=v;}};
            function key(){log.push('key');return 'k';}function rhs(){log.push('rhs');return '4';}
            var result=o[key()]-=rhs();return [result,stored,log];`;
        const code = `module.exports=function(){${body}};`;
        const legacy = await run(code, false);
        const armed = await run(code, true);
        assert.strictEqual(legacy.success, true, legacy.error);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(armed.returnValue, legacy.returnValue);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), [5, 5, ['key', 'get', 'rhs', 'set']]);
    });
});

(XChainVM ? describe : describe.skip)('ToNumber size meter comparisons and errors', function () {
    this.timeout(60000);
    it('keeps string comparisons string-based and preserves coercion hints', async function () {
        const body = `var hints=[],o={ [Symbol.toPrimitive]:function(h){hints.push(h);return '5';} };
            return ['10'<'2','10'=='10',o<6,o==5,hints];`;
        const code = `module.exports=function(){${body}};`;
        const legacy = await run(code, false);
        const armed = await run(code, true);
        assert.strictEqual(legacy.success, true, legacy.error);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(armed.returnValue, legacy.returnValue);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), [true, true, true, true, ['number', 'default']]);
        assert.ok(armed.gasUsed - legacy.gasUsed < 100, 'short values only');
    });

    it('preserves native TypeErrors and Number subclass identity', async function () {
        const body = `class N extends Number{};var n=new N('5');var out=[];
            try{+Symbol('x');out.push('miss');}catch(e){out.push(e.name+':'+e.message);}
            try{new isNaN('5');out.push('miss');}catch(e){out.push(e.name+':'+e.message);}
            try{new Math.abs('5');out.push('miss');}catch(e){out.push(e.name+':'+e.message);}
            var bad={ [Symbol.toPrimitive]:function(){return {};} };
            try{+bad;out.push('miss');}catch(e){out.push(e.name+':'+e.message);}
            return [out,n instanceof N,n instanceof Number,Number(n),
                [Number.name,isNaN.name,isFinite.name,Math.abs.name],
                [Number.length,isNaN.length,isFinite.length,Math.abs.length]];`;
        const code = `module.exports=function(){${body}};`;
        const legacy = await run(code, false);
        const armed = await run(code, true);
        assert.strictEqual(legacy.success, true, legacy.error);
        assert.strictEqual(armed.success, true, armed.error);
        assert.strictEqual(armed.returnValue, legacy.returnValue);
        const parsed = JSON.parse(armed.returnValue);
        assert.ok(parsed[0].every((message) => message.startsWith('TypeError:')), parsed[0]);
        assert.deepStrictEqual(parsed.slice(1), [true, true, 5,
            ['Number', 'isNaN', 'isFinite', 'abs'], [1, 1, 1, 1]]);
    });
});
