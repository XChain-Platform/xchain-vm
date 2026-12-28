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
 * A builtin that runs a contract's constructor pays for the object it makes
 *
 * Every function in the price table is called with a contract's constructor in each place
 * one can go: its receiver, each argument, and the species of the data it works on. Where
 * the constructor ran, the call must cost at least the price of `new` for each run, and as
 * much on top of the same call with the engine's own constructor where both come back. A builtin that starts to run one is found
 * here without a row being added for it.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { PRICE_TABLE } = require('../../../src/index/armed_harness/allocation_surface/price_table.js');
const { EXERCISES, setupFor } = require('../../determinism/allocation_meter/helpers/sweep_exercises.js');
const { functionExpression } = require('../../determinism/allocation_meter/helpers/sweep_rows.js');
const { measure } = require('../../determinism/allocation_meter/helpers/growth_hooks.js');

// The price of new, stated here so that a change of it shows.
const CONSTRUCT_GAS = 64;
// The same call with the engine's own constructor pays this much for the object it makes.
const OWN_OBJECT_GAS = 8;
// What the constructor gives back: itself, or a view, a buffer or a list made before the call.
const GIVES = ['undefined', 'V', 'B', 'L'];
const MAKER = 'var runs=0,way=0,V=new Uint8Array(64),B=new ArrayBuffer(64),L=[];function C(n){if(this instanceof C)runs++;return ' + GIVES.map((g, i) => (i < 3 ? 'way===' + i + '?' + g + ':' : g)).join('') + '}';
const ARGUMENTS = ['', '1', '1,2,3', '[1,2,3]', '"ab"', 'new Set([1,2])', '{length:2}'];

// Each way of handing C to the function f of a row.
function shapesOf(path) {
    const [receiver, args] = EXERCISES.get(path).small;
    const own = receiver === 'none' || receiver === 'new' ? null : receiver.replace(/#/g, '7');
    const given = args.replace(/#/g, '7').replace(/^,/, '');
    const out = ARGUMENTS.map((a) => 'f.call(C' + (a && ',' + a) + ')');
    out.push('f.call(C' + (given && ',' + given) + ')', 'f(C)', 'f(C,C)', 'f([1,2],C)', 'f(new Set([1]),C)', 'new f(C)', 'f.apply(null,[C])', 'f.bind(C)(1)');
    if (!own) return out;
    const tail = given && ',' + given;
    out.push('f.call(' + own + ',C)', 'f.call(' + own + ',1,C)', 'f.call(' + own + tail + ',C)');
    for (const named of ['C', '{[Symbol.species]:C}']) {
        // A builtin prototype's constructor cannot be written over, so the data gets a getter of its own for the call.
        const made = (rest) => '(function(r){r.__defineGetter__("constructor",function(){return ' + named + '});try{f.call(r' + rest + ')}finally{delete r.constructor}})(Object(' + own + '))';
        out.push(made(tail), made(''), made(',1'), made(',function(){return 1}'));
    }
    return out;
}

// The same call with the engine's own constructor: named in place of C, or left to the data.
const engineCall = (path, shape) => {
    const made = /^\(function\(r\)\{.*try\{f\.call\(r(.*)\)\}finally\{.*?\}\}\)\((.*)\)$/.exec(shape);
    return made ? 'f.call(' + made[2] + made[1] + ')' : shape.replace(/\bC\b/g, OWN(path));
};
const OWN = (path) => (path.startsWith('TypedArray') ? 'Uint8Array' : path.includes('.ArrayBuffer.') ? 'ArrayBuffer' : 'Array');

const program = (path, body) => ({ name: path, code: 'module.exports=function(){' + setupFor(functionExpression(path) + body) + MAKER + 'var f=' + functionExpression(path) + ';' + body + '};' });

// The shapes in which C ran, and how often.
async function runsOf(path) {
    const found = [];
    // A shape that ends the contract is tried with the others left out, in smaller and smaller parts.
    const attempt = async (ways, shapes) => {
        const body = 'var out=[];' + ways.flatMap((way) => shapes.map((s) => 'way=' + way + ';runs=0;try{' + s + '}catch(e){runs=-runs}out.push(runs);')).join('') + 'return out';
        const r = await measure(program(path, body));
        if (r.error === null) {
            JSON.parse(r.result).forEach((n, i) => { if (n !== 0) found.push([path, ways[Math.floor(i / shapes.length)], shapes[i % shapes.length], n]); });
            return;
        }
        assert.match(r.error, /^out_of_(gas|stack)/, path);
        const half = Math.ceil(shapes.length / 2);
        if (ways.length > 1) for (const way of ways) await attempt([way], shapes);
        else if (shapes.length > 1) { await attempt(ways, shapes.slice(0, half)); await attempt(ways, shapes.slice(half)); }
    };
    await attempt([0, 1, 2, 3], shapesOf(path));
    return found;
}

// Builtins that ran it when this was written. They must stay among those found, so the
// search cannot go blind.
const KNOWN = ['TypedArray.prototype.filter', 'TypedArray.prototype.map', 'TypedArray.prototype.slice', 'TypedArray.prototype.subarray', 'globalThis.ArrayBuffer.prototype.slice', 'globalThis.Array.from', 'globalThis.Array.of', 'TypedArray.from', 'TypedArray.of', 'globalThis.Array.prototype.concat', 'globalThis.Array.prototype.filter',
    'globalThis.Array.prototype.flat', 'globalThis.Array.prototype.flatMap', 'globalThis.Array.prototype.map', 'globalThis.Array.prototype.slice', 'globalThis.Array.prototype.splice'];

describe('builtins that run a constructor of the contract', function () {
    this.timeout(600000);
    let found;

    before(async function () {
        found = [];
        for (const [path, price] of PRICE_TABLE) if (price.class !== 'refused') found.push(...await runsOf(path));
    });

    it('are found by the search', function () {
        const paths = new Set(found.map((f) => f[0]));
        assert.deepStrictEqual(KNOWN.filter((path) => !paths.has(path)), []);
    });

    it('charge the price of new for each run, on top of the call', async function () {
        const cheap = [];
        for (const [path, way, shape, n] of found) {
            const gas = async (text) => (await measure(program(path, 'way=' + way + ';try{' + text + '}catch(e){}return 1'))).gas;
            // A call that threw made its object all the same. A negative count marks it.
            const cost = await gas(shape) - await gas(n < 0 ? '' : engineCall(path, shape));
            if (cost < CONSTRUCT_GAS * Math.abs(n) - OWN_OBJECT_GAS) cheap.push([path, GIVES[way], shape, n, cost]);
        }
        assert.deepStrictEqual(cheap, []);
    });
});

describe('a constructor of the contract reached indirectly', function () {
    this.timeout(600000);

    // Where the constructor is named by the data, by its prototype or by an engine constructor.
    const NAMED = {
        'its own constructor': 'u.__defineGetter__("constructor",function(){return {[Symbol.species]:C}})',
        'a prototype between': 'Object.setPrototypeOf(u,{constructor:{[Symbol.species]:C},__proto__:Object.getPrototypeOf(u)})',
        'a species on the engine constructor': 'u.constructor.__defineGetter__(Symbol.species,function(){return C})',
        'a prototype under the engine constructor': '(function(K){var S=function(){};S.__defineGetter__(Symbol.species,function(){return C});Object.setPrototypeOf(K,S)})(u.constructor)',
    };
    const CALLS = [['new Uint8Array(1)', 'V', ['u.slice()', 'u.subarray()', 'u.map(h)', 'u.filter(h)']], ['new ArrayBuffer(1)', 'B', ['u.slice()']]];
    for (const [name, put] of Object.entries(NAMED)) {
        it('pay for a species reached through ' + name, async function () {
            for (const [data, given, calls] of CALLS) for (const call of calls) {
                const cost = async (setup) => {
                    const code = (body) => program('TypedArray', 'way=' + GIVES.indexOf(given) + ';var h=function(x){return x},u=' + data + ',K=u.constructor;try{' + setup + '}catch(e){}runs=0;' + body + 'return runs');
                    const [once, twice] = [await measure(code(call + ';')), await measure(code(call + ';' + call + ';'))];
                    assert.deepStrictEqual([once.error, twice.error], [null, null]);
                    return [twice.gas - once.gas, Number(twice.result) - Number(once.result)];
                };
                const [[plain, none], [guest, runs]] = [await cost(''), await cost(put)];
                assert.strictEqual(none, 0, call);
                assert.ok(plain < CONSTRUCT_GAS, 'the engine\'s own constructor was charged as a guest: ' + call + ' ' + plain);
                assert.ok(guest - plain >= (CONSTRUCT_GAS - OWN_OBJECT_GAS) * runs, [name, data, call, runs, guest, plain].join());
                if (name !== 'a prototype under the engine constructor') assert.strictEqual(runs, 1, [name, data, call].join());
            }
        });
    }

    // The slack an engine leaves in an object grows with the widest one its constructor made.
    const WIDE = 'var t,L=[],R=new Uint8Array(1);function Z(z){t=this;if(z==1){' + Array.from({ length: 110 }, (_, j) => 'this.p' + j + '=1').join(';') + '}return R}new Z(1);function Y(z){t=this;if(z==1){' + Array.from({ length: 110 }, (_, j) => 'this.p' + j + '=1').join(';') + '}return L}new Y(1);';
    for (const call of ['Uint8Array.of.call(Z)', 'Uint8Array.from.call(Z,"")', 'Uint8Array.from.call(Z,[])', 'Array.of.call(Y)', 'Array.from.call(Y,"")']) {
        it('end by gas, not memory, when each object is kept: ' + call, async function () {
            const r = await measure({ name: call, code: 'module.exports=function(){' + WIDE + 'for(var k=globalThis.k=[];;)k.push([' + Array(20).fill('(' + call + ',t)').join() + '])};' });
            assert.match(String(r.error), /^out_of_gas/);
            assert.ok(r.bytes <= 56 * 1048576, 'held ' + r.bytes);
        });
    }
});
