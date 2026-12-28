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
 **********************************************************************
 * Prints how the dearest programs end at given depths, as one JSON object on the last
 * line. Argument: a JSON object of program names, each with its list of depths.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { createVM, execute } = require('../../../fuzz/helpers/harness.js');
const PROGRAMS = require('./dearest_programs.js');

(async () => {
    const vm = createVM({ maxCpuTimeMs: 50000, gasCeiling: 2e10 }), ends = {};
    for (const [name, depths] of Object.entries(JSON.parse(process.argv[2]))) {
        ends[name] = [];
        for (const depth of depths) {
            const r = await execute(vm, PROGRAMS[name](depth), { network: 'regtest', blockContext: { height: 0, timestamp: 1900000000, hash: 'margin' } });
            ends[name].push(r.success ? 'ok' : r.error);
        }
    }
    process.stdout.write('\n' + JSON.stringify(ends));
})().catch((error) => { process.stderr.write(String(error.stack)); process.exitCode = 1; });
