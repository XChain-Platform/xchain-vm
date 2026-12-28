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
 * How each built-in is kept from outgrowing its gas, against the live sandbox
 *
 * Every function a walk of the sandbox reaches has one treatment and a reason. Then each
 * function is called with objects a contract made, of several shapes, in a sandbox whose
 * natives report what they receive: one the table says is built in the harness, or given
 * only what the harness read, must never receive such an object.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const path = require('path');
const { spawn } = require('child_process');
const { PRICE_TABLE } = require('../../../src/index/armed_harness/allocation_surface/price_table.js');
const { NATIVE_TREATMENT, READERS } = require('../../../src/index/armed_harness/allocation_surface/native_treatment.js');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');
const { walkSurface } = require('./helpers/surface_walk.js');
const { spy, wrappedNatives } = require('./helpers/native_spy.js');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);

const runScript = path.join(__dirname, '..', '..', 'helpers', 'deep_stack', 'run_script.js');

const PARTS = 6;
const KINDS = ['list', 'build', 'refuse', 'place', 'slot', 'small', 'none'];
const MAY_RECEIVE = ['place', 'slot', 'small', 'none'];
const ALLOWED = new Set(Object.values(READERS).flat());

// Array methods that change their receiver: harness code stands in for anything but an array.
const IN_PLACE = new Set([...NATIVE_TREATMENT].filter(([name, row]) => row.how === 'place' && name.startsWith('globalThis.Array.prototype.')).map(([name]) => name.slice(11)));
// Rows with no native of their own: host calls.
const HARNESS_OWN = /^globalThis\.xchain\./;

const untreated = (surface, table) => surface.filter((name) => !table.has(name));

// The records of natives that may not receive a contract's object.
function directPasses(rows) {
    return rows.filter(([, native]) => {
        if (native.startsWith('did not run')) return !native.includes('out_of_gas');
        if (native.endsWith(' object') && IN_PLACE.has(native.slice(0, -7))) return true;
        const name = native.replace(/ (this|object)$/, '');
        const key = ['globalThis.' + name, name, name.replace('get ', 'get globalThis.'), name.replace('Object.prototype', 'proto(Function.prototype)')]
            .find((k) => NATIVE_TREATMENT.has(k));
        return !ALLOWED.has(native) && !ALLOWED.has(name) && !(key && MAY_RECEIVE.includes(NATIVE_TREATMENT.get(key).how));
    });
}

function part(i) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [runScript, path.join(__dirname, 'helpers', 'native_spy.js'), String(i), String(PARTS)], { env: { ...process.env, FC_SEED: '1' } });
        let text = '', errors = '';
        child.stdout.on('data', (d) => { text += d; });
        child.stderr.on('data', (d) => { errors += d; });
        child.on('error', reject);
        child.on('close', (code) => {
            const line = text.split('\n').filter((l) => l.startsWith('{"rows"')).pop();
            if (code === 0 && line) resolve(JSON.parse(line).rows); else reject(new Error('part ' + i + ': ' + errors.slice(-500)));
        });
    });
}

describe('native treatment table', function () {
    this.timeout(300000);
    let surface;

    before(async function () { surface = (await walkSurface('regtest')).functions.map((f) => f.path); });

    it('names every function the live sandbox reaches, and no other', function () {
        assert.ok(surface.length > 350, 'the walk stopped early: ' + surface.length);
        assert.deepStrictEqual(untreated(surface, NATIVE_TREATMENT), [], 'reachable and untreated');
        assert.deepStrictEqual([...NATIVE_TREATMENT.keys()].filter((name) => !surface.includes(name)), [], 'treated and unreachable');
        assert.deepStrictEqual([...NATIVE_TREATMENT.keys()].filter((name) => !PRICE_TABLE.has(name)), []);
    });

    it('gives each a kind, and a reason unless it makes nothing', function () {
        for (const [name, row] of NATIVE_TREATMENT) {
            assert.ok(KINDS.includes(row.how), name);
            assert.ok(row.how === 'none' || row.note.length > 10, name);
        }
    });

    it('would report a function the table does not name', function () {
        const short = new Map(NATIVE_TREATMENT);
        short.delete('globalThis.Object.fromEntries');
        assert.deepStrictEqual(untreated(surface, short), ['globalThis.Object.fromEntries']);
    });

    it('needs no row for the families no contract can reach', async function () {
        const vm = createVM();
        vm.beginBlock();
        try {
            const r = await execute(vm, 'module.exports=function(){return [typeof Reflect,typeof RegExp,typeof Proxy,typeof BigInt].join()};',
                { network: 'regtest', blockContext: { height: 0, timestamp: 1900000000, hash: 'treatment' } });
            assert.strictEqual(r.returnValue, '"undefined,undefined,undefined,undefined"');
        } finally { vm.endBlock(); }
    });
});

describe('objects a contract made and the natives that receive them', function () {
    this.timeout(600000);

    it('gives none to a native that is fed or replaced by the harness', async function () {
        const rows = (await Promise.all(Array.from({ length: PARTS }, (_, i) => part(i)))).flat();
        assert.ok(new Set(rows.map(([, native]) => native)).size > 150, 'the spy saw too little: ' + rows.length);
        assert.deepStrictEqual(directPasses(rows), []);
    });

    // trimLeft and trimRight are second names of trimStart and trimEnd.
    it('watches every native whose row says it is fed or replaced by the harness', async function () {
        const watched = new Set(await wrappedNatives());
        const blind = [...NATIVE_TREATMENT].filter(([name, row]) => ['list', 'build'].includes(row.how) && !HARNESS_OWN.test(name))
            .map(([name]) => name.replace('globalThis.', '').replace('trimLeft', 'trimStart').replace('trimRight', 'trimEnd')).filter((name) => !watched.has(name));
        assert.deepStrictEqual(blind, []);
    });

    // Each edit hands a contract's object straight to a native, as an earlier harness did.
    for (const [name, from, to, call] of [
        ['Object.fromEntries', '__amObjectMaker(name, Object[name])', 'Object[name]', 'globalThis.Object.fromEntries'],
        ['Array.prototype.slice', "if (obj === Array.prototype) made = __amMethodMaker(name, native);", 'if (obj === Array.prototype) return;', 'globalThis.Array.prototype.slice'],
        ['Array.prototype.push', "function __amChanged(name, o, a) {", 'function __amChanged(name, o, a) { if (name === "push") return __amApply(__amPushNative, o, a);', 'globalThis.Array.prototype.push'],
        ['String.prototype.padEnd', "'padStart', 'padEnd'].forEach(__amTextFirst)", "'padStart'].forEach(__amTextFirst)", 'String.prototype.padEnd'],
    ]) {
        it('would report one given to ' + name, async function () {
            const change = (source) => {
                assert.strictEqual(source.split(from).length, 2, from);
                return source.replace(from, () => to);
            };
            const found = directPasses(await spy([call], change)).map(([, native]) => native.replace(/ (this|object)$/, ''));
            assert.deepStrictEqual([...new Set(found)], [name]);
            assert.deepStrictEqual(directPasses(await spy([call])), []);
        });
    }
});
