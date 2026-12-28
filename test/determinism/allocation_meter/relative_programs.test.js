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
 * Natives given awkward contract objects, each program in its own isolate
 *
 * COPY_RUNS sets how many processes run each program. Every run must end the same way on
 * the same gas, with less than half the heap limit in use, and never by filling it.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const path = require('path');
const { spawn } = require('child_process');
const { RELATIVES } = require('./helpers/relative_programs.js');

const helper = path.join(__dirname, 'helpers', 'relative_programs.js');
const runScript = path.join(__dirname, '..', '..', 'helpers', 'deep_stack', 'run_script.js');
const RUNS = Number(process.env.COPY_RUNS) || 1;
const WIDTH = Number(process.env.COPY_WIDTH) || 4;
const PARTS = 16;
// Half the 112 MB heap these programs were first held to. The limit is far above it now;
// this line shows when a price stops covering what it pays for.
const HALF_HEAP = 56 * 1048576;

function outcomes(part) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [runScript, helper, String(part), String(PARTS)], { env: { ...process.env, FC_SEED: '1' } });
        let text = '';
        child.stdout.on('data', (d) => { text += d; });
        child.stderr.resume();
        child.on('error', reject);
        child.on('close', (code, signal) => resolve({ ended: signal || code, rows: text.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) }));
    });
}

describe('natives given awkward contract objects', function () {
    this.timeout(1200000);
    const seen = new Map();

    before(async function () {
        const jobs = Array.from({ length: PARTS * RUNS }, (_, i) => i % PARTS);
        await Promise.all(Array.from({ length: WIDTH }, async () => {
            while (jobs.length) {
                const { ended, rows } = await outcomes(jobs.shift());
                assert.strictEqual(ended, 0, 'a program ended its process after ' + (rows.length && rows[rows.length - 1].name));
                for (const row of rows) seen.set(row.name, [...(seen.get(row.name) || []), row]);
            }
        }));
    });

    it('runs every program in every process', function () {
        assert.deepStrictEqual(Object.keys(RELATIVES).filter((name) => (seen.get(name) || []).length !== RUNS), []);
    });

    it('ends each on gas, the depth limit or an error of its own, well inside the heap', function () {
        const bad = [];
        for (const [name, rows] of seen) for (const r of rows)
            if (!r.alive || r.used >= HALF_HEAP || !/^(out_of_gas|out_of_stack|error): /.test(String(r.error))) bad.push([name, r.error, r.used]);
        assert.deepStrictEqual(bad, []);
    });

    it('ends each the same way on the same gas every time', function () {
        for (const [name, rows] of seen) for (const r of rows) assert.deepStrictEqual([r.error, r.gas], [rows[0].error, rows[0].gas], name);
    });
});
