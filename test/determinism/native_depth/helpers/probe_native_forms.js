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
 ********************************************************************/
// @ts-nocheck
// @ts-nocheck
'use strict';

// Runs the ladder of every form and a fixed set of random nestings of them, and prints, on
// the last line, one JSON object of ends.
const { createVM, execute } = require('../../../fuzz/helpers/harness.js');
const { FORMS, nesting } = require('./native_forms.js');

const RANDOM_PROGRAMS = 200;
const DEPTHS = [10, 20, 40, 60, 80, 100, 130, 200, 264, 530];
const ARGUMENT_COUNTS = [10, 60, 120, 250];

// A fixed sequence, so every process and host runs the same programs.
function sequence(seed) {
    let state = seed >>> 0;
    return (n) => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return Math.floor(state / 4294967296 * n);
    };
}

function programs() {
    const out = {}, names = Object.keys(FORMS), pick = sequence(1221);
    for (const name of names) for (const depth of [60, 264, 530]) out[name + ' ' + depth] = nesting([name], depth);
    for (let i = 0; i < RANDOM_PROGRAMS; i++) {
        const mix = Array.from({ length: 2 + pick(5) }, () => names[pick(names.length)]);
        const depth = DEPTHS[pick(DEPTHS.length)], args = ARGUMENT_COUNTS[pick(ARGUMENT_COUNTS.length)];
        out[`${i}: ${depth} of ${mix.join(' ')} (${args})`] = nesting(mix, depth, args);
    }
    return out;
}

async function main() {
    const vm = createVM({ maxCpuTimeMs: 30000 });
    const ends = {};
    vm.beginBlock();
    try {
        for (const [name, code] of Object.entries(programs())) {
            const result = await execute(vm, code, { network: 'regtest', blockContext: { height: 0, timestamp: 1900000000, hash: 'forms' } });
            ends[name] = [result.success ? 'ok ' + result.returnValue : result.error, result.gasUsed, JSON.stringify(result.stateChanges)];
        }
    } finally { vm.endBlock(); }
    process.stdout.write('\n' + JSON.stringify(ends));
}

main().catch((error) => { process.stderr.write(String(error.stack)); process.exitCode = 1; });
