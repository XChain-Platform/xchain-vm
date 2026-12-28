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
 * Runs the programs of every case once in five fresh processes and hands the results to
 * the test files. NATIVE_REACH_TREE names another checkout to test; the default is this one.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { fork } = require('child_process');
const path = require('path');

const TREE = path.resolve(process.env.NATIVE_REACH_TREE || path.join(__dirname, '../../../../..'));
const PROCESSES = 5;
const CASES = [
    ...require('./allocation_results_cases.js'),
    ...require('./allocation_order_cases.js'),
    ...require('./depth_limits_cases.js'),
    ...require('./replaced_globals_cases.js'),
];

function runProcess(programs, start) {
    return new Promise((resolve, reject) => {
        const child = fork(path.join(__dirname, 'worker.js'), [TREE], { silent: true });
        let results = null, stderr = '';
        child.stdout.resume();
        child.stderr.on('data', (text) => { stderr = (stderr + text).slice(-2000); });
        child.on('message', (message) => { results = message; });
        child.on('error', reject);
        child.on('exit', (code, signal) => (results ? resolve(results)
            : reject(new Error('worker ended without results: ' + code + ' ' + signal + ' ' + stderr))));
        child.send({ programs, start });
    });
}

let pending = null;

// { 'case title/program name': [{ result, heapBytes } from each process] }
function allResults() {
    if (pending) return pending;
    const programs = CASES.flatMap((c) => Object.entries(c.programs).map(([name, p]) =>
        ({ id: c.title + '/' + name, ...(typeof p === 'string' ? { body: p } : p) })));
    const step = Math.floor(programs.length / PROCESSES);
    pending = Promise.all(Array.from({ length: PROCESSES }, (_, i) => runProcess(programs, i * step)))
        .then((runs) => Object.fromEntries(programs.map((p) => [p.id, runs.map((run) => run[p.id])])));
    return pending;
}

module.exports = { allResults };
