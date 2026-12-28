/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * This file is part of XChain Platform. Licensed under the GNU Affero
 * General Public License v3.0 or later; see LICENSE.md. A commercial
 * license (without AGPL source-disclosure terms) is available -
 * contact legal@dankest.llc.
 *
 ********************************************************************/
// @ts-nocheck
'use strict';

// Prints one JSON object on the last line, for a shard i/n of the syntax positions:
//   ends             how each ends at a few widths and depths
//   deepest          the deepest depth at which each finishes, by width
//   finish <depths>  how each ends at the depths given, in the form deepest prints
const { createVM, execute } = require('../../../fuzz/helpers/harness.js');
const { POSITIONS, position } = require('./syntax_positions.js');

const RUNS = [[1000, 4], [1000, 90], [1000, 150], [200, 60], [0, 30]];
const WIDTHS = [0, 1000];
const [, , shardOf, mode, given] = process.argv;
const [shard, shards] = shardOf.split('/').map(Number);
const NAMES = Object.keys(POSITIONS).filter((name, i) => i % shards === shard);
const BLOCK = { height: 0, timestamp: 1900000000, hash: 'positions' };
// Enough gas that only the depth budget ends a deep run.
const vm = createVM({ maxCpuTimeMs: 30000, gasCeiling: mode === 'ends' ? 1000000 : 2e10 });
const run = (name, width, depth) => execute(vm, position(name, width, depth), { network: 'regtest', blockContext: BLOCK });

const MODES = {
    async ends(name, out) {
        for (const [width, depth] of RUNS) {
            const result = await run(name, width, depth);
            out[name + ' ' + width + ' ' + depth] = [result.success ? 'ok ' + result.returnValue : result.error, result.gasUsed, JSON.stringify(result.stateChanges)];
        }
    },
    async deepest(name, out) {
        for (const width of WIDTHS) {
            let finishes = 0, ends = 600;
            while (ends - finishes > 1) {
                const depth = (finishes + ends) >> 1;
                if ((await run(name, width, depth)).success) finishes = depth; else ends = depth;
            }
            out[name + ' ' + width] = finishes;
        }
    },
    async finish(name, out) {
        const depths = JSON.parse(given);
        for (const width of WIDTHS) {
            const result = await run(name, width, depths[name + ' ' + width]);
            out[name + ' ' + width] = result.success ? 'ok' : result.error;
        }
    },
};

(async () => {
    const out = {};
    vm.beginBlock();
    try { for (const name of NAMES) await MODES[mode](name, out); } finally { vm.endBlock(); }
    process.stdout.write('\n' + JSON.stringify(out));
})().catch((error) => { process.stderr.write(String(error.stack)); process.exitCode = 1; });
