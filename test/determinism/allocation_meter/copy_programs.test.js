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
 * Harness copies and private functions, each program in fresh processes
 *
 * COPY_RUNS sets how many processes a program gets; every one must end the same way, on
 * the same gas, with less than half the heap limit in use.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const path = require('path');
const { spawn } = require('child_process');
const { PROGRAMS } = require('./helpers/copy_programs.js');

const helper = path.join(__dirname, 'helpers', 'copy_programs.js');
const runScript = path.join(__dirname, '..', '..', 'helpers', 'deep_stack', 'run_script.js');
const RUNS = Number(process.env.COPY_RUNS) || 1;
const WIDTH = Number(process.env.COPY_WIDTH) || 4;
// Half the 112 MB heap these programs were first held to. The limit is far above it now;
// this line shows when a price stops covering what it pays for.
const HALF_HEAP = 56 * 1048576;

function outcome(name) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [runScript, helper, name], { env: { ...process.env, FC_SEED: '1' } });
        let text = '';
        child.stdout.on('data', (d) => { text += d; });
        child.stderr.resume();
        child.on('error', reject);
        child.on('close', (code, signal) => {
            const line = text.split('\n').filter((l) => l.startsWith('{')).pop();
            if (line) resolve(JSON.parse(line)); else reject(new Error(name + ' ended its process: ' + (signal || code)));
        });
    });
}

describe('harness copies and private functions in fresh processes', function () {
    this.timeout(1800000);
    const outcomes = {};

    // Every process at once would crowd the host: a few at a time, all before the first check.
    before(async function () {
        const jobs = Object.keys(PROGRAMS).flatMap((name) => Array(RUNS).fill(name));
        Object.keys(PROGRAMS).forEach((name) => { outcomes[name] = []; });
        await Promise.all(Array.from({ length: WIDTH }, async () => {
            while (jobs.length) { const name = jobs.shift(); outcomes[name].push(await outcome(name).catch((e) => ({ died: e.message }))); }
        }));
    });

    for (const [name, program] of Object.entries(PROGRAMS)) {
        it(name + (program.ends ? ' ends on gas' : ' reaches nothing of the harness'), function () {
            assert.strictEqual(outcomes[name].length, RUNS);
            for (const r of outcomes[name]) {
                assert.ok(r.alive && r.used < HALF_HEAP, JSON.stringify(r));
                if (program.ends) assert.match(String(r.error), program.ends);
                else assert.deepStrictEqual([r.error, r.result], [null, program.equals]);
                assert.strictEqual(r.gas, outcomes[name][0].gas);
            }
        });
    }
});
