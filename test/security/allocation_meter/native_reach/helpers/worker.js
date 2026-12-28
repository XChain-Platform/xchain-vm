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
 * Runs every program it is sent in one fresh process, each in its own VM and isolate.
 * The first argument is the root of the tree under test.
 ********************************************************************/
// @ts-nocheck
'use strict';

const path = require('path');

const tree = process.argv[2];
const { createVM, execute } = require(path.join(tree, 'test/fuzz/helpers/harness.js'));
const TIMESTAMP = 1900000000;

async function runProgram({ body, timestamp, ceiling }) {
    const vm = createVM({ maxCpuTimeMs: 30000, gasCeiling: ceiling });
    const manager = vm.isolateManager, dispose = manager.dispose.bind(manager);
    let heapBytes = null;
    manager.dispose = (isolate) => {
        if (isolate && !isolate.isDisposed) heapBytes = isolate.getHeapStatisticsSync().used_heap_size;
        dispose(isolate);
    };
    vm.beginBlock();
    try {
        const r = await execute(vm, 'module.exports=function(xchain){' + body + '};', {
            network: 'regtest',
            blockContext: { height: 0, timestamp: timestamp || TIMESTAMP, hash: 'native-reach' },
        });
        const result = {
            success: r.success, error: r.error || null, gasUsed: r.gasUsed, returnValue: r.returnValue,
            stateChanges: r.stateChanges, emittedActions: r.emittedActions,
        };
        return { result: JSON.stringify(result), heapBytes };
    } finally { vm.endBlock(); }
}

process.on('message', async ({ programs, start }) => {
    const out = {};
    // Each process starts at a different program, so an order effect shows as a difference.
    for (let i = 0; i < programs.length; i++) {
        const program = programs[(i + start) % programs.length];
        out[program.id] = await runProgram(program);
    }
    process.send(out, () => process.disconnect());
});
