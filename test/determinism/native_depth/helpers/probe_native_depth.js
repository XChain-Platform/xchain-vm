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
'use strict';

// Runs every program of depth_programs.js in this process and prints, on the last line, one JSON
// object of ends: 'ok <return value>' or the error, each with the gas it used.
const { createVM, execute } = require('../../../fuzz/helpers/harness.js');
const { MAKERS, LADDERS, CHAINS, chain, REPORTED } = require('./depth_programs.js');

const LADDER_DEPTHS = [255, 256, 257, 2300, 5500];
const CHAIN_LENGTHS = [60, 240, 700, 1500];

function programs() {
    const out = {};
    for (const [name, [body]] of Object.entries(REPORTED)) out['reported ' + name] = body;
    for (const [name, make] of Object.entries(LADDERS)) for (const d of LADDER_DEPTHS) out[name + ' ' + d] = make(d);
    for (const [name, step] of Object.entries(CHAINS)) for (const n of CHAIN_LENGTHS) out['chain ' + name + ' ' + n] = chain(step, n);
    return out;
}

async function main() {
    const vm = createVM({ maxCpuTimeMs: 30000 });
    const ends = {};
    vm.beginBlock();
    try {
        for (const [name, body] of Object.entries(programs())) {
            const result = await execute(vm, 'module.exports=function(xchain){' + MAKERS + body + '}',
                { network: 'regtest', blockContext: { height: 0, timestamp: 1900000000, hash: 'native-depth' } });
            const end = result.success ? 'ok ' + (name.startsWith('returned') ? 'value' : result.returnValue) : result.error;
            ends[name] = [end, result.gasUsed];
        }
    } finally { vm.endBlock(); }
    process.stdout.write('\n' + JSON.stringify(ends));
}

main().catch((error) => { process.stderr.write(String(error.stack)); process.exitCode = 1; });
