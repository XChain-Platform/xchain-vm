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
 * What a call keeps alive, and what the metering rewrite adds, is paid for
 *
 * An arguments object keeps the scope of the parameters it is tied to. A program that
 * packs the source limit with work for the metering helpers builds a call for each. And
 * no helper is a global a contract can look up, replace or call.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const acorn = require('acorn');
const walk = require('acorn-walk');
const { meterCode } = require('../../../src/metering.js');
const { ALLOCATION_SLOT_GAS } = require('../../../src/metering/allocation_costs.js');
const { sourceGas } = require('../../../src/metering/source_price.js');
const { RESERVED_IDENTIFIERS, ALLOC_HELPERS } = require('../../../src/metering/reserved_identifiers.js');
const { measure } = require('../../determinism/allocation_meter/helpers/growth_hooks.js');

const contract = (body) => 'module.exports=function(){' + body + '};';
const run = (body) => measure({ name: 'kept', code: contract(body) });
const HALF_THE_HEAP = 56 * 1048576;
const names = (n) => Array.from({ length: n }, (_, j) => 'a' + j.toString(36)).join();

// Without the price of the source, which differs between the bodies compared here.
async function gasOf(body) {
    const r = await run(body);
    assert.strictEqual(r.error, null, body.slice(0, 200) + ' => ' + r.error);
    return r.gas - sourceGas(contract(body));
}

describe('the scope an arguments object keeps', function () {
    this.timeout(120000);

    const FORMS = {
        'a declaration': (params, body) => 'function f(' + params + '){' + body + '}',
        'an expression': (params, body) => 'var f=function(' + params + '){' + body + '};',
        'a method': (params, body) => 'var o={f(' + params + '){' + body + '}},f=o.f;',
        'a class method': (params, body) => 'class C{static f(' + params + '){' + body + '}}var f=C.f;',
        'a function whose arrow reads them': (params, body) => 'function f(' + params + '){return (()=>{' + body + '})()}',
    };
    for (const [name, make] of Object.entries(FORMS)) {
        for (const given of ['', '1']) {
            it('is charged to ' + name + ' called with ' + (given ? 'one argument' : 'none'), async function () {
                const cost = async (n) => await gasOf(make(names(n), 'return arguments') + 'f(' + given + ');f(' + given + ');return 1') -
                    await gasOf(make(names(n), 'return arguments') + 'f(' + given + ');return 1');
                const extra = await cost(80) - await cost(2);
                assert.ok(extra >= 78 * ALLOCATION_SLOT_GAS, '78 more parameters cost ' + extra);
            });
        }
    }

    for (const n of [80, 150]) {
        it('ends a contract that keeps the arguments of ' + n + ' parameters by its gas', async function () {
            const r = await run('function f(' + names(n) + '){return arguments}for(var k=globalThis.k=[];;)k.push(f())');
            assert.match(String(r.error), /^out_of_gas/);
            assert.ok(r.bytes <= HALF_THE_HEAP, 'held ' + r.bytes);
        });
    }
});

describe('the price of the calls the metering rewrite adds', function () {
    this.timeout(120000);

    const GATES = { meterAllocations: true, meterToNumber: true, specEvalOrder: true, meterCallSpread: true, meterRestPattern: true, nativeStackTerminal: true };
    const FREE = 500, EACH = 16;
    function helperCalls(code) {
        const out = meterCode(code, GATES);
        let count = 0;
        walk.full(acorn.parse(typeof out === 'string' ? out : out.code, { ecmaVersion: 'latest', sourceType: 'script' }), (node) => {
            if (node.type === 'CallExpression' && ALLOC_HELPERS.includes(node.callee.name)) count++;
        });
        return count;
    }
    // A function nobody calls, so its text is all it costs.
    const packed = (n) => 'function idle(x){' + 'x=x+x;'.repeat(n) + '}return 1';

    it('is nothing up to 500 calls and 16 gas for each one after', async function () {
        // A statement too: the gas a block costs grows with its statements, called or not.
        const plain = (n) => packed(n).replace(/x=x\+x;/g, 'x=x,x;');
        for (const n of [10, 499, 500, 501, 510, 5000]) {
            // The harness makes one more call, for the table of function texts.
            assert.strictEqual(helperCalls(contract(packed(n))), n + 1);
            const paid = await gasOf(packed(n)) - await gasOf(plain(n));
            assert.strictEqual(paid, EACH * Math.max(0, n - FREE), n + ' calls');
        }
    });
});

describe('the metering helpers', function () {
    this.timeout(120000);

    it('are no properties of the global object', async function () {
        const r = await run('var found=[];for(var o=globalThis;o;o=Object.getPrototypeOf(o))Object.getOwnPropertyNames(o).forEach(n=>{if(n.startsWith("__"))found.push(n)});return found.sort()');
        assert.deepStrictEqual([r.error, JSON.parse(r.result)], [null, ['__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__', '__proto__']]);
    });

    for (const name of RESERVED_IDENTIFIERS) {
        it('keep their price when a contract defines a global ' + name, async function () {
            const key = '"_"+"' + name.slice(1) + '"';
            const work = 'var a=[1,2],t="x",o={};for(var i=0;i<20;i++){t=t+i;t+="y";o.t+=t;a=[...a,i];o={...o,[t]:`${t}${i}`};Math.max(...a)}return t.length';
            const [plain, taken] = [await run('globalThis["k"+"' + name.slice(1) + '"]=function(){return 0};' + work), await run('globalThis[' + key + ']=function(){return 0};' + work)];
            assert.deepStrictEqual([plain.error, taken.error, taken.result], [null, null, plain.result]);
            assert.strictEqual(taken.gas, plain.gas);
        });
        it('cannot be called through a computed ' + name, async function () {
            const r = await run('return typeof globalThis["_"+"' + name.slice(1) + '"]');
            assert.deepStrictEqual([r.error, r.result], [null, '"undefined"']);
        });
    }
});
