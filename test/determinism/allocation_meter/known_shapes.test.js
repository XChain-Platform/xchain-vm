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
 * A fixed subset of the generated sweep (run_sweep.js runs all of it), one
 * fresh process per row: the shapes that once passed half the isolate heap or
 * ended out of memory at the gas ceiling. Armed, each must reach the ceiling
 * under half the heap. The controls run the same rows on mainnet, where the
 * gate is off, and must still fail there, so a row that stops measuring
 * anything is noticed. The last test holds the heaviest shapes known to the
 * same bound, which the fixed heap limit is sized for.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { sweep } = require('./helpers/run_sweep.js');
const { functionRows, syntaxRows } = require('./helpers/sweep_rows.js');

const WIDTH = 3;
const BIG = 'var big="\\u0800".repeat(100000);';
const at = (holder, names, form) => names.split(' ').map((n) => holder + '.' + n + ' ' + form);

// Results sized by a number's digits, an encoder's expansion or a case mapping.
const TEXT = [
    ...at('Number.prototype', 'toString', 'direct small x60'), ...at('Number.prototype', 'toString', 'direct large x1'),
    ...at('Number.prototype', 'toString', 'call small x60'), ...at('Number.prototype', 'toString', 'apply small x60'),
    ...at('Number.prototype', 'toString', 'bind small x60'), ...at('Number.prototype', 'toFixed', 'direct large x1'),
    ...at('globalThis', 'encodeURIComponent encodeURI escape', 'direct large x1'),
    ...at('globalThis', 'encodeURIComponent', 'direct small x60'),
    ...at('String.prototype', 'toUpperCase toLowerCase', 'direct large x1'),
    ...at('String.prototype', 'anchor replaceAll split', 'direct large x1'),
];
// Results sized by what an argument references, and names read off a function.
const BUILT = [
    ...at('globalThis.Array.prototype', 'flat flatMap join concat slice map', 'direct large x1'),
    ...at('globalThis.Array.prototype', 'slice map entries', 'direct small x60'),
    ...at('globalThis.JSON', 'stringify parse', 'direct large x1'),
    ...at('globalThis.Object', 'entries getOwnPropertyDescriptors', 'direct large x1'),
    ...at('Function.prototype', 'bind', 'direct large x1'),
    ...at('TypedArray.prototype', 'join slice', 'direct large x1'),
];
const SYNTAX = ['concat read by index', 'concat used as a key', 'concat compared', 'template', 'empty class',
    'for in keys', 'arguments object', 'arguments iterator', 'fn.arguments by a pattern',
    'name read off a bound function', 'caught error naming a long key',
    'array spread', 'object spread', 'delete from a literal', 'wide literal as a prototype', 'index write that turns a long array sparse', 'string index', 'length write',
].map((name) => 'syntax ' + name);

// A concat flattened by a method call.
const EXTRA = [
    { name: 'flattened concat', setup: BIG, step: 'var t=big+i;t.charCodeAt(0);a.push(t)' },
];

// Heap the engine holds past what the program names: field slack a constructor
// reserves, dictionaries, and strings joined from single characters.
const SLACK = Array.from({ length: 250 }, (_, i) => 'this.p' + i + '=1').join(';');
const HEAVIEST = [
    { name: 'constructor slack', setup: 'function C(z){if(z){' + SLACK + '}}globalThis.first=new C(1);', step: 'a.push(new C())' },
    { name: 'constructor slack through Array.of', setup: 'function C(z){if(z===true){' + SLACK + '}}globalThis.first=new C(true);var of=Array.of;',
        step: 'a.push(' + Array(400).fill('of.call(C)').join(',') + ')' },
    { name: 'constructor slack through Array.from', setup: 'function C(z){if(z===true){' + SLACK + '}}globalThis.first=new C(true);var t=Array(200).fill(0);',
        step: 'a.push(Array.from(t,function(){return new C()}))' },
    { name: 'constructor slack through a species', setup: 'function C(z){if(z){' + SLACK + '}}globalThis.first=new C(1);' +
        'class Q extends Array{static get [Symbol.species](){return C}}var q=Q.from([1]);', step: 'a.push(q.flat())' },
    { name: 'template helper on single characters', setup: 'var h=globalThis["_"+"_tmpl"],p=Array(256).fill("x");', step: 'a.push(h(p))' },
    { name: 'object used as a prototype', setup: '', step: 'var q={};' + Array.from({ length: 40 }, (_, i) => 'q.k' + i + '=1').join(';') + ';a.push(q,Object.create(q))' },
];

// Rows only the gate bounds.
const CONTROLS = [
    ...at('Number.prototype', 'toString', 'direct small x60'), ...at('Number.prototype', 'toString', 'direct large x1'),
    ...at('Number.prototype', 'toString', 'apply small x60'), ...at('globalThis', 'encodeURIComponent encodeURI', 'direct large x1'),
    ...at('globalThis.Array.prototype', 'concat slice', 'direct large x1'), ...at('globalThis.JSON', 'parse', 'direct large x1'),
    ...at('globalThis.Object', 'entries getOwnPropertyDescriptors', 'direct large x1'),
    ...at('Function.prototype', 'bind', 'direct large x1'), ...SYNTAX, 'flattened concat',
];

function pick(names) {
    const all = new Map(syntaxRows().concat(functionRows(), EXTRA).map((row) => [row.name, row]));
    return names.map((name) => {
        assert.ok(all.has(name), 'no such row: ' + name);
        return all.get(name);
    });
}

async function results(names, network) {
    const out = [];
    await sweep(pick(names), { width: WIDTH, network, onResult: (r) => out.push(r) });
    assert.strictEqual(out.length, names.length);
    return out;
}

async function assertBounded(names) {
    const bad = (await results(names, 'regtest')).filter((r) => r.verdict !== 'pass' || !/^out_of_gas/.test(r.status));
    assert.deepStrictEqual(bad, []);
}

describe('allocation meter known shapes in fresh processes', function () {
    this.timeout(600000);

    it('keeps number, encoder and case-mapping text under half the heap', () => assertBounded(TEXT));
    it('keeps built arrays, joined and serialized text under half the heap', () => assertBounded(BUILT));
    it('keeps allocating syntax under half the heap', () => assertBounded(SYNTAX.concat(EXTRA.map((row) => row.name))));

    it('keeps the heaviest shapes under half the heap', async function () {
        const out = [];
        await sweep(HEAVIEST, { width: WIDTH, network: 'regtest', onResult: (r) => out.push(r) });
        assert.deepStrictEqual(out.filter((r) => r.verdict !== 'pass' || !/^out_of_gas/.test(r.status)), []);
        // They need the fixed limit: at least one passes the heap the default configuration gives.
        assert.ok(out.some((r) => r.used > 11), JSON.stringify(out));
    });

    it('still fails the same shapes with the gate off', async function () {
        const held = (await results(CONTROLS, 'mainnet')).filter((r) => !/^(out_of_memory|over_half|host_death)$/.test(r.verdict));
        assert.deepStrictEqual(held, []);
    });
});
