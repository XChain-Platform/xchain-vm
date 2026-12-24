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
 * No function or syntax form measures data, runs contract code, then builds from the data
 *
 * Every row of the price table and every syntax form that can run contract code midway
 * is run with its receiver, each argument and its elements growing or shrinking at each
 * such moment (helpers/growth_hooks.js). What the heap holds at the end has to stay
 * within what the gas paid for.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const path = require('path');
const { spawn } = require('child_process');
const { NATIVE_TREATMENT } = require('../../../src/index/armed_harness/allocation_surface/native_treatment.js');
const { programs, calls, measure, LIMIT } = require('./helpers/growth_hooks.js');

const runScript = path.join(__dirname, '..', '..', 'helpers', 'deep_stack', 'run_script.js');
const PARTS = 12, WIDTH = Number(process.env.GROWTH_WIDTH) || 6;
// Rows that end on something else: a buffer moves only once, an object has no member
// target for a rest, and a hooked apply calls itself down to the depth limit.
const OTHER_END = [/^error: .*detached/, /^error: banned syntax/, /^out_of_stack/];

function part(i) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [runScript, path.join(__dirname, 'helpers', 'growth_hooks.js'), String(i), String(PARTS)], { env: { ...process.env, FC_SEED: '1' } });
        let text = '', errors = '';
        child.stdout.on('data', (d) => { text += d; });
        child.stderr.on('data', (d) => { errors = (errors + d).slice(-500); });
        child.on('error', reject);
        child.on('close', (code, signal) => {
            const line = text.split('\n').filter((l) => l.startsWith('{"rows"')).pop();
            if (code === 0 && line) resolve(JSON.parse(line).rows); else reject(new Error('part ' + i + ' ended ' + (signal || code) + ': ' + errors));
        });
    });
}

// A row whose isolate died has no reading, and held more than any limit.
const over = (rows) => rows.filter((r) => r.bytes === null || !(r.bytes <= LIMIT)).map((r) => r.name + ' held ' + r.bytes + ' after ' + r.error);

describe('data that changes size while a native or a syntax form runs', function () {
    this.timeout(900000);
    const all = programs();
    const rows = [];

    before(async function () {
        const queue = Array.from({ length: PARTS }, (_, i) => i);
        await Promise.all(Array.from({ length: WIDTH }, async () => { while (queue.length) { const more = await part(queue.shift()); rows.push(...more); } }));
    });

    it('hooks every place of every function that takes a receiver or an argument', function () {
        const hooked = new Set(calls().map(([, name]) => name));
        // What is left out takes nothing a contract could hook, or is refused outright.
        const left = [...NATIVE_TREATMENT].filter(([name, row]) => !hooked.has(name) && row.how !== 'refuse').map(([name]) => name);
        assert.deepStrictEqual(left.filter((name) => !/^globalThis\.xchain\.(get|isLogFull)/.test(name)), ['Function.prototype', 'TypedArray']);
        for (const [name] of calls()) assert.ok(all.some((p) => p.name.startsWith(name + ' ')), name);
        assert.strictEqual(rows.length, all.length);
        assert.ok(all.length > 2500, 'too few programs: ' + all.length);
    });

    it('holds no more than the gas paid for, in every row', function () {
        assert.deepStrictEqual(over(rows), []);
    });

    it('spends its gas in every row, or ends on a named error', function () {
        assert.deepStrictEqual(rows.filter((r) => !/^out_of_gas/.test(r.error) && !OTHER_END.some((e) => e.test(r.error))), []);
    });

    // Each edit puts the measuring back before the contract code, as an earlier harness had it.
    for (const [name, row, from, to] of [
        ['an object rest', 'syntax object rest after a getter up', "{ __amKeyedSpread(op === 'Z' ? __amTakeRest() : a, __amAllocGas);", '{'],
        ['a typed array join', 'TypedArray.prototype.join argument 0 own up', 'if (m !== n)', 'if (false)'],
    ]) {
        it('would report ' + name + ' that builds what it did not measure', async function () {
            const one = all.find((p) => p.name === row);
            const change = (source) => {
                assert.strictEqual(source.split(from).length, 2, from);
                return source.replace(from, () => to);
            };
            assert.strictEqual(over([await measure(one, change)]).length, 1);
            assert.deepStrictEqual(over([await measure(one)]), []);
        });
    }
});
