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
 * The worker contracts run in under the native depth rule, in both execution modes: what
 * it answers, what it refuses, and that a lost or missing worker is a host fault and
 * never a contract result, while a run that fills the engine's heap is a contract result.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { XChainVM, makeVM, hashResult, BASE, HAVE_IVM, GAS_SCHEDULE, LIMITS, GAS_CEILING } = require('./process_executor.test/support/executor_setup.js');
const ProcessExecutor = require('../../src/process-executor.js');

const ARMED = { ...BASE, network: 'regtest', blockContext: { height: 5, timestamp: 1900000000, hash: 'deep' } };
const FAULT = 'out_of_stack: maximum call depth exceeded';
const code = (body) => 'module.exports=function(xchain){' + body + '}';
const GOOD = code('xchain.state.set("k",1);return 7');
const TOO_DEEP = code('function f(n){return n?f(n-1)+1:0}return f(100000)');
const ENDLESS = code('for(;;);');
// Arrays kept until the engine's heap limit ends the run.
const FILL_HEAP = code('var K=globalThis.K=[];for(;;)K[K.length]=new Array(10000).fill(1)');
const isHostFault = (pattern) => (e) => e.name === 'HostFaultError' && e.code === 'EXECUTOR_UNAVAILABLE' && pattern.test(e.message);
const soon = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SHORT_WALL_CLOCK = require.resolve('../helpers/deep_stack/short_wall_clock.js');
const NO_THREAD_WORKER = require.resolve('../helpers/deep_stack/no_thread_worker.js');

// A gas ceiling no loop reaches, so only the clock, the heap or a signal ends a run.
const NO_GAS_LIMIT = 1e15;
const makeEndless = (execution = 'subprocess') => new XChainVM({ gasSchedule: GAS_SCHEDULE, gasCeiling: NO_GAS_LIMIT, limits: LIMITS, execution });

let vm;
const run = (body, more) => vm.execute({ ...ARMED, code: body, ...more });
const isGood = (r) => assert.deepStrictEqual([r.success, r.returnValue, r.error], [true, '7', null]);

// One VM a test, shut down after it.
const suite = (title, body) => (HAVE_IVM ? describe : describe.skip)(title, function () {
    this.timeout(60000);
    afterEach(async function () { if (vm) { await vm.shutdown(); vm = null; } });
    body();
});

suite('deep stack worker', function () {
    for (const mode of ['in-process', 'subprocess']) describe(mode, function () {
        beforeEach(function () { vm = makeVM(mode); vm.beginBlock(); });

        it('runs a contract that passes after one that fails', async function () {
            const failed = await run(TOO_DEEP);
            assert.deepStrictEqual([failed.success, failed.error, failed.gasUsed], [false, FAULT, GAS_CEILING]);
            isGood(await run(GOOD));
            const thrown = await run(code('throw new Error("no")'));
            assert.deepStrictEqual([thrown.success, thrown.stateChanges], [false, []]);
            isGood(await run(GOOD));
        });

        it('answers two runs made at once, each with its own result', async function () {
            const [first, second, third] = await Promise.all([run(GOOD), run(TOO_DEEP), run(code('return xchain.state.get("k")'), { state: { k: 'mine' } })]);
            isGood(first);
            assert.strictEqual(second.error, FAULT);
            assert.strictEqual(third.returnValue, '"mine"');
        });

        it('refuses opts that hold a function and names the field', async function () {
            for (const [field, value] of Object.entries({
                oracleData: { getPrice: () => '1' }, balances: { addr: { TICK: () => '1' } }, attestationData: { responses: { a: { payload: () => 'x' } } },
            })) await assert.rejects(run(GOOD, { [field]: value }), isHostFault(new RegExp('not serializable: ' + field + ' ')));
            isGood(await run(GOOD, { oracleData: { snapshotAge: 1, prices: {}, rounds: {} } }));
        });

        it('ends an allocation past the heap by gas, in the contract', async function () {
            const r = await run(code('return new Array(100000000).fill("x").length'));
            assert.match(r.error, /^out_of_gas/);
            assert.strictEqual(r.gasUsed, GAS_CEILING);
        });
    });

    it('gives the same result in both modes', async function () {
        const results = {};
        for (const mode of ['in-process', 'subprocess']) {
            vm = makeVM(mode); vm.beginBlock();
            results[mode] = [];
            for (const body of [GOOD, TOO_DEEP, code('xchain.log("a");throw new Error("b")')]) results[mode].push(hashResult(await run(body)));
            await vm.shutdown();
        }
        vm = null;
        assert.deepStrictEqual(results['in-process'], results.subprocess);
    });

    it('starts no worker for a run below the rule', async function () {
        vm = makeVM('subprocess'); vm.beginBlock();
        isGood(await vm.execute({ ...BASE, code: GOOD, network: 'testnet' }));
        assert.strictEqual(vm._deep, null);
    });
});

suite('deep stack worker, a run past a limit', function () {
    it('gives no result for a run that reaches the clock, and keeps its worker', async function () {
        vm = makeEndless(); vm.beginBlock();
        const options = process.env.NODE_OPTIONS;
        process.env.NODE_OPTIONS = (options || '') + ' --require=' + SHORT_WALL_CLOCK;
        const first = run(GOOD);
        if (options === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = options;
        isGood(await first);
        const worker = vm._deep._child.pid;
        await assert.rejects(run(ENDLESS), isHostFault(/wall clock of 300 ms/));
        isGood(await run(GOOD));
        assert.strictEqual(vm._deep._child.pid, worker);
    });

    for (const mode of ['in-process', 'subprocess']) it('settles a run that fills the heap as out_of_memory, ' + mode, async function () {
        vm = makeEndless(mode); vm.beginBlock();
        const r = await run(FILL_HEAP);
        assert.match(String(r.error), /^out_of_memory/);
        assert.deepStrictEqual([r.success, r.gasUsed, r.stateChanges], [false, NO_GAS_LIMIT, []]);
        isGood(await run(GOOD));
    });
});

suite('deep stack worker, a worker lost', function () {
    // SIGABRT and SIGTRAP are how the engine ends a process its host has no memory for.
    for (const signal of ['SIGKILL', 'SIGSEGV', 'SIGABRT', 'SIGTRAP']) it('rejects the run a worker lost to ' + signal + ' held and starts another', async function () {
        vm = makeEndless(); vm.beginBlock();
        isGood(await run(GOOD));
        const worker = vm._deep._child.pid;
        const lost = run(ENDLESS), queued = run(GOOD);
        const refused = assert.rejects(lost, isHostFault(/lost mid-run/));
        await soon(50);
        process.kill(worker, signal);
        await refused;
        isGood(await queued);
        assert.notStrictEqual(vm._deep._child.pid, worker);
    });

    it('replaces a worker that died between runs', async function () {
        vm = makeVM('subprocess'); vm.beginBlock();
        isGood(await run(GOOD));
        process.kill(vm._deep._child.pid, 'SIGKILL');
        await soon(200);
        isGood(await run(GOOD));
    });

    it('rejects a run its worker stops answering', async function () {
        vm = makeVM('subprocess'); vm.beginBlock();
        isGood(await run(GOOD));
        const watchdog = vm._deep._watchdogMs;
        vm._deep._watchdogMs = 200;
        process.kill(vm._deep._child.pid, 'SIGSTOP');
        await assert.rejects(run(GOOD), isHostFault(/stopped answering/));
        vm._deep._watchdogMs = watchdog;
        isGood(await run(GOOD));
    });

    it('rejects on a host that cannot start the thread', async function () {
        const executor = new ProcessExecutor({ gasSchedule: GAS_SCHEDULE, gasCeiling: GAS_CEILING, limits: LIMITS }, undefined,
            { workerPath: NO_THREAD_WORKER, deathIsHostFault: true });
        try { await assert.rejects(executor.execute({ ...ARMED, code: GOOD }), isHostFault(/./)); }
        finally { await executor.shutdown(); }
    });

    it('rejects after a shutdown and starts no worker', async function () {
        vm = makeVM('subprocess');
        await vm.shutdown();
        await assert.rejects(run(GOOD), isHostFault(/./));
        assert.strictEqual(vm._deep, null);
    });
});
