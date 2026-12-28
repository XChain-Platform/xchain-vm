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
 * Out-of-process executor: the host-abort containment fix.
 *
 * Verifies that subprocess execution: (1) produces results identical to
 * in-process for normal contracts, (2) survives a contract that aborts the
 * V8 host process (the Array(1e8).fill bug) by returning a deterministic
 * resource failure and respawning, (3) carries plain-data snapshots across
 * the IPC boundary.
 ********************************************************************/
// @ts-nocheck


const { assert, hashResult, GAS_SCHEDULE, LIMITS, GAS_CEILING, makeVM, BASE, HAVE_IVM } = require('./support/executor_setup.js');

    // One abort does not say whose fault it was, so the execution runs again on a
    // fresh worker. An abort that follows the passed host check is the contract's own
    // and RESOLVES the fabricated host-termination every validator sees; it must NOT
    // reject. SIGABRT stands in for the V8 fatal abort a host-aborting contract raises.
(HAVE_IVM ? describe : describe.skip)('process_executor: out-of-process execution', function () {
    this.timeout(60000);

    it('a single in-flight self-inflicted worker abort still FABRICATES (resolves), not rejects', async function () {
        const ProcessExecutor = require('../../../src/process-executor.js');
        const exec = new ProcessExecutor({ gasSchedule: GAS_SCHEDULE, gasCeiling: GAS_CEILING, limits: LIMITS });
        exec.beginBlock();
        try {
            await exec.execute({ ...BASE, code: `module.exports = function(){ return 1; };` }); // ensure ready
            const inFlight = exec.execute({ ...BASE, code: `module.exports = function(){ return 2; };` });
            const [, entry] = [...exec._pending].pop();
            entry.proveHost = entry.hostProven = true; // the repeat, past its host check
            if (exec._child) exec._child.kill('SIGABRT'); // abort mid-flight (not _broken)
            const r = await inFlight;
            assert.strictEqual(r.success, false, 'in-flight crash should resolve a host-termination');
            assert.strictEqual(r.gasUsed, GAS_CEILING, 'fabricated result clamps gasUsed to the ceiling');
        } finally {
            await exec.shutdown();
        }
    });

    it('a first in-flight abort is repeated and gives the real result', async function () {
        const ProcessExecutor = require('../../../src/process-executor.js');
        const exec = new ProcessExecutor({ gasSchedule: GAS_SCHEDULE, gasCeiling: GAS_CEILING, limits: LIMITS });
        exec.beginBlock();
        try {
            await exec.execute({ ...BASE, code: `module.exports = function(){ return 1; };` });
            const inFlight = exec.execute({ ...BASE, code: `module.exports = function(){ return 2; };` });
            exec._child.kill('SIGABRT');
            const r = await inFlight;
            assert.strictEqual(r.returnValue, '2', 'an outside abort is not a contract outcome: ' + r.error);
        } finally {
            await exec.shutdown();
        }
    });
});
