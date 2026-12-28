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
 * Pattern P3 registry guard.
 ********************************************************************/
// @ts-nocheck

'use strict';

const assert = require('node:assert/strict');
const { createVM, execute, XChainVM } = require('../../fuzz/helpers/harness.js');
const { HARNESS_SOURCE } = require('../../../src/index/runtime/harness_source.js');
const {
    HARNESS_SOURCE_OBSERVABLE_NATIVE_INPUT_METER,
} = require('../../../src/index/armed_harness/observable_native_input_meter.js');
const REGISTRY_MEMBERS = require('./members.json');

const CONTEXT = { height: 100, timestamp: 4000000000, hash: 'p3-registry' };
const SHORT_GAS_CEILING = 20000;
const LONG_LENGTH = 30000;
const LONG_NUMERIC = '7'.repeat(LONG_LENGTH);

function arrayBefore(source, marker) {
    const end = source.indexOf(marker);
    assert.ok(end >= 0, 'registry marker missing: ' + marker);
    const start = source.lastIndexOf('[', end);
    assert.ok(start >= 0, 'registry array missing: ' + marker);
    return Function('return ' + source.slice(start, end))();
}

function namedArray(source, name) {
    const marker = 'var ' + name + ' = [';
    const declaration = source.indexOf(marker);
    assert.ok(declaration >= 0, 'named registry missing: ' + name);
    const start = source.indexOf('[', declaration);
    const end = source.indexOf('];', start);
    assert.ok(end >= 0, 'named registry terminator missing: ' + name);
    return Function('return ' + source.slice(start, end + 1))();
}

function arrayRegistryMembers(source) {
    const members = new Set(arrayBefore(source,
        '.forEach(function(m) { __meterLen(Array.prototype, m); });'));
    for (const name of arrayBefore(source, '.forEach(__meterSparseCallback);')) members.add(name);
    for (const match of source.matchAll(/__msort\('([^']+)'\);/g)) members.add(match[1]);
    for (const match of source.matchAll(/var __\w+ = Array\.prototype\.([A-Za-z0-9_]+);/g)) members.add(match[1]);
    return [...members].filter(name => typeof Array.prototype[name] === 'function').sort();
}

function arrayStaticRegistryMembers(source) {
    const members = [...source.matchAll(/var __\w+ = Array\.([A-Za-z0-9_]+);/g)]
        .map(match => match[1])
        .filter(name => source.includes(`__lockMethod(Array, '${name}'`));
    return [...new Set(members)].filter(name => typeof Array[name] === 'function').sort();
}

function returnsNumber(name) {
    try {
        return typeof globalThis[name] === 'function' && typeof globalThis[name]('1') === 'number';
    } catch {
        return false;
    }
}

function numericRegistryMembers(source) {
    const globals = namedArray(source, '__globalFns')
        .filter(returnsNumber);
    const aliases = [...source.matchAll(/__meterAlias\(Number, '([^']+)'/g)].map(match => match[1]);
    return [...new Set([...globals.map(name => 'globalThis.' + name), ...aliases.map(name => 'Number.' + name)])].sort();
}

function stringRegistryMembers(source) {
    const members = new Set(arrayBefore(source, '.forEach(function(m) { __meterLen(String.prototype, m); });'));
    for (const match of source.matchAll(/__mreplace\('([^']+)'\);/g)) members.add(match[1]);
    for (const match of source.matchAll(/var __\w+ = String\.prototype\.([A-Za-z0-9_]+);/g)) members.add(match[1]);
    for (const match of source.matchAll(/__meterAlias\(String\.prototype, '([^']+)'/g)) members.add(match[1]);
    return [...members].filter(name => typeof String.prototype[name] === 'function').sort();
}

const CALLBACK_MEMBERS = new Set([
    'every', 'filter', 'find', 'findIndex', 'findLast', 'findLastIndex', 'flatMap', 'forEach', 'map', 'some',
]);

function argumentsForArrayMethod(name) {
    if (CALLBACK_MEMBERS.has(name)) return '[function(){return false;}]';
    if (['reduce', 'reduceRight'].includes(name)) return '[function(a){return a;},0]';
    if (['indexOf', 'lastIndexOf', 'includes'].includes(name)) return '[9]';
    if (name === 'copyWithin') return '[0,1]';
    if (name === 'splice' || name === 'toSpliced') return '[0,0]';
    if (name === 'with') return '[0,1]';
    if (name === 'fill') return '[1]';
    if (name === 'join') return '[""]';
    return '[]';
}

async function run(body, gasCeiling = 1000000) {
    const vm = createVM({ gasCeiling, maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try {
        const source = `module.exports=function(){${body}};`;
        return await execute(vm, source, {
            method: 'default', network: 'regtest', blockContext: CONTEXT,
        });
    } finally {
        if (vm.endBlock) vm.endBlock();
    }
}

// A contract length getter may answer differently on every read. A meter that
// charges from one read while the native walks from another pays for 1 and
// walks the rest, so the two-faced getter starts small. The growing getter
// starts at a length whose native walk takes many seconds, and the row bounds
// elapsed host time itself: regtest fixes the wall-clock budget at 30 s whatever
// maxCpuTimeMs says, and that budget does not cut a native hole walk short, so
// a walk before the charge ends late, in out_of_gas or the wall-clock error.
const LATER_LENGTH = 4096;
const WALK_BUDGET_MS = 2000;
const LENGTH_GETTERS = Object.freeze({
    'two-faced': () => `reads++;return reads===1?1:${LATER_LENGTH};`,
    'valueOf-faced': () => `return {valueOf(){reads++;return reads===1?1:${LATER_LENGTH};}};`,
    'toString-faced': () => `return {valueOf(){return this;},toString(){reads++;return reads===1?'1':'${LATER_LENGTH}';}};`,
    // A plain receiver walks its holes about four times slower than a typed one.
    growing: kind => `reads++;return reads===1?${kind === 'typed' ? 8589934592 : 2147483648}:9007199254740991;`,
});

function registryChangeMessage(label, actual, expected) {
    const added = actual.filter(name => !expected.includes(name));
    const removed = expected.filter(name => !actual.includes(name));
    const names = values => values.length ? values.join(', ') : 'none';
    return `${label} registry changed; added: ${names(added)}; removed: ${names(removed)}. ` +
        'Update members.json in the same change that edits the registry.';
}

function assertRegistryMembers(label, actual, fixtureKey) {
    const expected = REGISTRY_MEMBERS[fixtureKey];
    assert.deepStrictEqual(actual, expected, registryChangeMessage(label, actual, expected));
}

function hostileReceiver(kind, getter, spread) {
    const proto = `{get length(){${getter}}}`;
    const base = kind === 'typed' ? `var t=new Uint8Array(1);Object.setPrototypeOf(t,${proto});` : `var t=${proto};`;
    return 'var reads=0;' + base + (spread ? 't[Symbol.isConcatSpreadable]=true;' : '');
}

function walkTargets(arrayMembers, staticMembers) {
    const targets = arrayMembers.map(name => ({
        label: 'Array.prototype.' + name, spread: name === 'concat',
        call: `Array.prototype[${JSON.stringify(name)}].apply(t,${argumentsForArrayMethod(name)});`,
    }));
    for (const name of staticMembers) {
        targets.push({ label: 'Array.' + name, spread: false, call: `Array[${JSON.stringify(name)}](t);` });
    }
    return targets;
}

async function assertWalkPaid(target, kind, shape) {
    const body = hostileReceiver(kind, LENGTH_GETTERS[shape](kind), target.spread) + target.call + 'return reads;';
    const start = process.hrtime.bigint();
    const result = await run(body);
    const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
    const label = `${target.label} on a ${shape} ${kind} receiver`;
    // Array.from is built in the harness from one length read, so it may finish on that one.
    if (target.label === 'Array.from' && result.success) { assert.strictEqual(result.returnValue, '1', label); return; }
    assert.strictEqual(result.success, false, `${label} succeeded after ${result.returnValue} length reads`);
    assert.match(result.error, /^out_of_gas:/, label + ': ' + result.error);
    assert.ok(elapsedMs < WALK_BUDGET_MS, `${label} ran ${Math.round(elapsedMs)} ms before refusal`);
}

function registerArrayRows() {
    const arrayMembers = arrayRegistryMembers(HARNESS_SOURCE);
    assert.ok(arrayMembers.length >= 15, 'Array registry unexpectedly small');
    it('pins the exact Array prototype registry members', function () {
        assertRegistryMembers('Array prototype', arrayMembers, 'arrayRegistryMembers');
    });
    for (const name of arrayMembers) {
        it(`prices Array.prototype.${name} from a hostile typed receiver`, async function () {
            const spread = name === 'concat' ? 't[Symbol.isConcatSpreadable]=true;' : '';
            const body = 'var t=new Uint8Array(1);' + spread +
                'Object.setPrototypeOf(t,{get length(){throw new Error("native walk reached");}});' +
                `Array.prototype[${JSON.stringify(name)}].apply(t,${argumentsForArrayMethod(name)});return 1;`;
            const result = await run(body);
            assert.strictEqual(result.success, false, name);
            assert.match(result.error, /^out_of_gas:/, name + ': ' + result.error);
        });
    }

    const staticMembers = arrayStaticRegistryMembers(HARNESS_SOURCE);
    assert.ok(staticMembers.length >= 1, 'Array static registry unexpectedly small');
    it('pins the exact Array static registry members', function () {
        assertRegistryMembers('Array static', staticMembers, 'arrayStaticRegistryMembers');
    });
    for (const name of staticMembers) {
        it(`prices Array.${name} from a hostile typed receiver`, async function () {
            const body = 'var t=new Uint8Array(1);' +
                'Object.setPrototypeOf(t,{get length(){throw new Error("native walk reached");}});' +
                `Array[${JSON.stringify(name)}](t);return 1;`;
            const result = await run(body);
            assert.strictEqual(result.success, false, name);
            // Array.from reads the length itself, once, so the contract's own error comes out.
            assert.match(result.error, name === 'from' ? /^error: native walk reached/ : /^out_of_gas:/, name + ': ' + result.error);
        });
    }

    for (const target of walkTargets(arrayMembers, staticMembers)) {
        for (const shape of Object.keys(LENGTH_GETTERS)) {
            for (const kind of ['typed', 'plain']) {
                it(`never lets ${target.label} walk past its charge on a ${shape} ${kind} length`, async function () {
                    await assertWalkPaid(target, kind, shape);
                });
            }
        }
    }
}

function registerStringRows() {
    // A receiver whose toString answers short once and long after: the charge
    // and the native must both see the one converted string.
    const stringMembers = stringRegistryMembers(HARNESS_SOURCE + HARNESS_SOURCE_OBSERVABLE_NATIVE_INPUT_METER);
    assert.ok(stringMembers.length >= 15, 'String registry unexpectedly small');
    it('pins the exact String prototype registry members', function () {
        assertRegistryMembers('String prototype', stringMembers, 'stringRegistryMembers');
    });
    for (const name of stringMembers) {
        it(`String.prototype.${name} converts a two-faced receiver once`, async function () {
            const body = `var calls=0,o={toString:function(){calls++;return calls===1?'ab':'ab'.repeat(${LONG_LENGTH});}};` +
                `var r=String.prototype[${JSON.stringify(name)}].apply(o,['a','b']);` +
                'return [calls, r != null && typeof r.length === "number" ? r.length : -1];';
            const result = await run(body);
            assert.strictEqual(result.success, true, name + ': ' + result.error);
            assert.strictEqual(JSON.parse(result.returnValue)[0], 1, name + ' converted the receiver again');
        });
    }
}

function registerNumericRows() {
    const numericMembers = numericRegistryMembers(HARNESS_SOURCE_OBSERVABLE_NATIVE_INPUT_METER);
    assert.ok(numericMembers.length >= 4, 'numeric registry unexpectedly small');
    it('pins the exact numeric registry members', function () {
        assertRegistryMembers('numeric', numericMembers, 'numericRegistryMembers');
    });
    for (const member of numericMembers) {
        it(`${member} meters the converted string length`, async function () {
            const short = await run(`return ${member}('7',10);`, SHORT_GAS_CEILING);
            assert.strictEqual(short.success, true, member + ': ' + short.error);
            const long = await run(`return ${member}(${JSON.stringify(LONG_NUMERIC)},10);`, SHORT_GAS_CEILING);
            assert.strictEqual(long.success, false, member);
            assert.match(long.error, /^out_of_gas:/, member + ': ' + long.error);
        });

        it(`${member} converts a hostile object once`, async function () {
            const body = `var calls=0,o={toString:function(){calls++;return calls===1?'7':'7'.repeat(${LONG_LENGTH});}};` +
                `var value=${member}(o,10);return [calls,value];`;
            const result = await run(body, SHORT_GAS_CEILING);
            assert.strictEqual(result.success, true, member + ': ' + result.error);
            assert.deepStrictEqual(JSON.parse(result.returnValue), [1, 7]);
        });
    }
}

(XChainVM ? describe : describe.skip)('Pattern P3 registry guard', function () {
    this.timeout(120000);

    registerArrayRows();
    registerStringRows();
    registerNumericRows();
});
