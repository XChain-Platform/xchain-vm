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
 * One sweep row in a process of its own
 *
 * usage: node sweep_probe.js <row JSON> [network]
 * Runs the row's setup once, then its step until the gas ceiling, every result
 * rooted in a global array, and prints one JSON line with the outcome and the
 * heap reading taken as the isolate is disposed.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { createVM, execute } = require('../../../fuzz/helpers/harness.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'allocation-sweep' };

// heapMb replaces the heap limit the schedule sets, for a run that must not depend on it.
async function measure(row, network, heapMb) {
    const vm = createVM({ maxCpuTimeMs: 120000 });
    if (heapMb) {
        const create = vm.isolateManager.createIsolate.bind(vm.isolateManager);
        vm.isolateManager.createIsolate = () => create(heapMb);
    }
    let heap = null, alive = false;
    const dispose = vm.isolateManager.dispose.bind(vm.isolateManager);
    vm.isolateManager.dispose = (isolate) => {
        if (isolate && !isolate.isDisposed) { heap = isolate.getHeapStatisticsSync(); alive = true; }
        dispose(isolate);
    };
    vm.beginBlock();
    try {
        const code = 'module.exports=function(){' + row.setup + ';var a=globalThis.keepAlive=[];' +
            'for(var i=0;i<1000000;i++){' + row.step + '}return a.length;};';
        const state = { v: 'x', big: '\u0800'.repeat(20000) };
        const started = Date.now();
        const r = await execute(vm, code, { network, blockContext: BLOCK, state, stateData: state });
        const ms = Date.now() - started;
        const mib = (n) => Math.round(n / 10485.76) / 100;
        return { name: row.name, ms, alive, status: r.error ? String(r.error).slice(0, 120) : 'success', gas: r.gasUsed,
            used: heap && mib(heap.used_heap_size), total: heap && mib(heap.total_heap_size),
            external: heap && mib(heap.externally_allocated_size), limit: heap && mib(heap.heap_size_limit) };
    } finally { vm.endBlock(); }
}

module.exports = { measure };

if (require.main === module) measure(JSON.parse(process.argv[2]), process.argv[3] || 'regtest').then((r) => {
    process.stdout.write('\n' + JSON.stringify(r) + '\n');
}).catch((error) => { process.stderr.write(error.stack + '\n'); process.exitCode = 1; });
