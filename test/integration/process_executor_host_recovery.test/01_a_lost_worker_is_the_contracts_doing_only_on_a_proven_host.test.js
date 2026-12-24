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
 * A host out of memory and a contract that aborts the engine kill a worker with the
 * same signals. The run is repeated once behind a host check, so only the contract's
 * own abort becomes a result; the host's shortage halts or disappears.
 ********************************************************************/
// @ts-nocheck

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { assert, GAS_CEILING, makeVM, BASE, HAVE_IVM } = require('../process_executor.test/support/executor_setup.js');

const PRELOAD = path.join(__dirname, 'support', 'lost_worker_preload.js');
const ONE = { ...BASE, code: 'module.exports = function(){ return 1; };' };
const isHostFault = (e) => e && e.name === 'HostFaultError' && e.code === 'EXECUTOR_UNAVAILABLE';

// Run fn against a VM whose workers load the preload in the given mode.
async function withWorkers(env, fn) {
    const argv = process.execArgv;
    Object.assign(process.env, env);
    process.execArgv = argv.concat(['--require', PRELOAD]);
    const vm = makeVM('subprocess');
    vm.beginBlock();
    try { return await fn(vm); } finally {
        await vm.shutdown();
        process.execArgv = argv;
        for (const k of Object.keys(env)) delete process.env[k];
    }
}

(HAVE_IVM ? describe : describe.skip)('process_executor: out-of-process execution', function () {
    this.timeout(60000);

    it('a worker lost once to the host gives the contract its real result', async function () {
        const mark = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'xvm-lost-')), 'aborted');
        const r = await withWorkers({ XVM_TEST_ABORT: 'first', XVM_TEST_ABORT_MARK: mark }, (vm) => vm.execute(ONE));
        assert.ok(fs.existsSync(mark), 'no worker aborted, so the test proved nothing');
        assert.strictEqual(r.success, true, r.error);
        assert.strictEqual(r.returnValue, '1');
    });

    it('a host that stays short of memory rejects as a host fault, never out_of_resource', async function () {
        await withWorkers({ XVM_TEST_ABORT: 'starved' }, async (vm) => {
            await assert.rejects(vm.execute(ONE), isHostFault);
        });
    });

    it('a contract that kills every worker still resolves the clamp, and the block goes on', async function () {
        // The preload aborts the worker: whether the engine itself aborts depends on the CPU.
        await withWorkers({ XVM_TEST_ABORT: 'contract' }, async (vm) => {
            const killed = vm.execute({ ...BASE, code: 'module.exports = function(){ return "ABORTS_ITS_WORKER"; };' });
            const next = vm.execute(ONE);
            const r = await killed;
            assert.strictEqual(r.success, false);
            assert.match(r.error, /^out_of_resource: execution host terminated/);
            assert.strictEqual(r.gasUsed, GAS_CEILING);
            assert.strictEqual((await next).returnValue, '1');
        });
    });

    // A process limit on the child alone; macOS does not enforce one.
    (process.platform === 'linux' ? it : it.skip)('no address space limit turns "return 1" into a contract result', function () {
        const script = path.join(__dirname, 'support', 'limited_host_child.js');
        const seen = new Set();
        // The parent starts only sometimes up to 1100000 KB, and always from 1120000 KB.
        for (const kb of [1080000, 1085000, 1090000, 1100000, 1120000, 1200000]) {
            const r = spawnSync('bash', ['-c', 'ulimit -c 0; ulimit -v ' + kb + '; exec "$0" "$1"', process.execPath, script],
                { encoding: 'utf8', timeout: 30000 });
            const line = (r.stdout || '').split('\n').find((l) => l.startsWith('@@'));
            if (!line) continue;   // the parent itself could not start under this limit
            seen.add(line);
            assert.ok(line === '@@ ok 1' || line === '@@ host fault', kb + ' KB: ' + line);
        }
        assert.ok(seen.size > 0, 'no limit let the parent start, so the test proved nothing');
    });
});
