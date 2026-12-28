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
 * How the allocation sweep drives each function of the price table
 * Drive sweep rows through fresh processes
 *
 * usage: node run_sweep.js <out.jsonl> [width] [name regex] [network]
 * Rows already in the output file are skipped, so a stopped run resumes. A row
 * passes when it ends at the gas ceiling, or as a refusal the table lists, with
 * used heap, views' backing stores included, under half the isolate limit;
 * out_of_memory, a dead process, any other error or a larger heap fails it.
 ********************************************************************/
// @ts-nocheck
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { functionRows, syntaxRows } = require('./sweep_rows.js');
// Half the 112 MB heap these rows were first held to, far under the limit in force.
const HELD_MAX_MB = 56;

const runScript = path.join(__dirname, '..', '..', '..', 'helpers', 'deep_stack', 'run_script.js');

function runRow(row, network) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [runScript, path.join(__dirname, 'sweep_probe.js'), JSON.stringify(row), network],
            { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FC_SEED: process.env.FC_SEED || '1' } });
        let out = '', err = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { err += d; });
        const timer = setTimeout(() => child.kill('SIGTERM'), 240000);
        child.on('close', (code, signal) => {
            clearTimeout(timer);
            let result;
            try { result = JSON.parse(out.trim().split('\n').pop()); }
            catch (e) { result = { name: row.name, status: 'host_death', code, signal, text: (/FATAL[^\n]*/.exec(err) || [err.slice(-200)])[0] }; }
            resolve(result);
        });
    });
}

function verdict(row, result) {
    if (result.status === 'host_death') return 'host_death';
    if (/^out_of_memory/.test(result.status)) return 'out_of_memory';
    // Refused before an isolate existed, so there is no heap to read.
    if (result.used === null) return 'error';
    // The engine reports a limit a little above the one it was given.
    if (result.used + result.external >= Math.min(result.limit / 2, HELD_MAX_MB)) return 'over_half';
    // Hand calls of the depth hook run out of call depth before they run out of gas.
    if (/^out_of_(gas|stack)/.test(result.status)) return 'pass';
    return row.refused && /is not available/.test(result.status) ? 'refused' : 'error';
}

async function sweep(rows, { width, network, onResult }) {
    const queue = rows.slice();
    await Promise.all(Array.from({ length: width }, async () => {
        while (queue.length) {
            const row = queue.shift();
            const result = await runRow(row, network);
            onResult({ ...result, verdict: verdict(row, result) }, row);
        }
    }));
}

module.exports = { sweep, runRow, verdict };

if (require.main === module) {
    const [, , out, width, filter, network] = process.argv;
    const done = new Set(fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).name) : []);
    const rows = syntaxRows().concat(functionRows())
        .filter((r) => !done.has(r.name) && (!filter || new RegExp(filter).test(r.name)));
    const counts = {};
    sweep(rows, { width: Number(width) || 2, network: network || 'regtest', onResult(result) {
        counts[result.verdict] = (counts[result.verdict] || 0) + 1;
        fs.appendFileSync(out, JSON.stringify(result) + '\n');
        if (result.verdict !== 'pass') process.stdout.write(JSON.stringify(result) + '\n');
    } }).then(() => process.stdout.write('rows ' + rows.length + ' ' + JSON.stringify(counts) + '\n'));
}
