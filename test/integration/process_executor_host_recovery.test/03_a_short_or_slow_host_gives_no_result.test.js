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
 **********************************************************************
 * A host short of address space, or slowed until a run reaches the wall clock, gives no
 * result for a run under the allocation meter: the run is a host fault, and the same run on
 * a host with room and time gives the result it always gives.
 ********************************************************************/
// @ts-nocheck
'use strict';

const path = require('path');
const { spawnSync } = require('child_process');
const { assert, makeVM, BASE, HAVE_IVM } = require('../process_executor.test/support/executor_setup.js');
const { ARMED_RUNS } = require('./support/limited_host_child.js');
const { slowProcess } = require('../../helpers/deep_stack/slow_process.js');

const CHILD = path.join(__dirname, 'support', 'limited_host_child.js');
const SHORT_WALL_CLOCK = require.resolve('../../helpers/deep_stack/short_wall_clock.js');
const ARMED = { ...BASE, network: 'regtest', blockContext: { height: 5, timestamp: 1900000000, hash: 'host' } };
const isHostFault = (e) => e.name === 'HostFaultError' && e.code === 'EXECUTOR_UNAVAILABLE';

// How each armed run ends in a process whose address space is limited to kb, or null where
// the process itself cannot start.
function limited(kb) {
    const r = spawnSync('bash', ['-c', 'ulimit -c 0; ulimit -v ' + kb + '; exec "$0" "$1" armed', process.execPath, CHILD],
        { encoding: 'utf8', timeout: 100000 });
    const lines = (r.stdout || '').split('\n').filter((l) => l.startsWith('@@'));
    return lines.length === 2 * Object.keys(ARMED_RUNS).length ? lines : null;
}

(HAVE_IVM ? describe : describe.skip)('process_executor: a short or slow host', function () {
    this.timeout(240000);

    // macOS does not enforce the limit.
    (process.platform === 'linux' ? it : it.skip)('1.6 GB of address space halts a run and never changes its result', function () {
        const halts = (line) => line.endsWith('host fault'), roomy = limited('unlimited');
        assert.ok(roomy !== null && !roomy.some(halts), String(roomy));
        // An arm64 host fits a run in 1.6 GB and an x86-64 one does not, so tighter ones follow.
        const short = [1600000, 1300000, 1100000].map(limited);
        assert.ok(short[0] !== null, 'nothing started under 1.6 GB');
        assert.ok(short.flat().some((line) => line !== null && halts(line)), 'no limit took anything away');
        for (const lines of short) if (lines !== null) lines.forEach((line, i) => assert.ok(line === roomy[i] || halts(line), line + ' for ' + roomy[i]));
    });

    it('a host too slow for the clock halts the run, and gives its result once it is fast again', async function () {
        const options = process.env.NODE_OPTIONS, vm = makeVM('subprocess');
        const run = (code) => vm.execute({ ...ARMED, code });
        vm.beginBlock();
        process.env.NODE_OPTIONS = (options || '') + ' --require=' + SHORT_WALL_CLOCK;
        process.env.XVM_TEST_WALL_MS = '5000';
        const started = run('module.exports=function(){return 1};');
        if (options === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = options;
        delete process.env.XVM_TEST_WALL_MS;
        try {
            await started;
            const usual = await run(ARMED_RUNS.busy);
            assert.match(usual.error, /^out_of_gas/);
            const release = slowProcess(vm._deep._child, 0.98);
            try { await assert.rejects(run(ARMED_RUNS.busy), isHostFault); } finally { release(); }
            assert.deepStrictEqual(await run(ARMED_RUNS.busy), usual);
        } finally { await vm.shutdown(); }
    });
});
