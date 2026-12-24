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
 * A source too long to compile once metered ends in one of three ways, and the CPU
 * picks which: the engine refuses it, its isolate is lost or its worker aborts. The size
 * limit ends it one way before any of them. Below that activation a lost isolate must
 * stay a halt: any result for it would differ from what another healthy host stores.
 ********************************************************************/
// @ts-nocheck

const path = require('path');
const { spawnSync } = require('child_process');
const { assert, GAS_CEILING, HAVE_IVM } = require('../process_executor.test/support/executor_setup.js');

const support = (name) => path.join(__dirname, 'support', name);
const REFUSED = 'error: contract too large to run once metered';

function runModes(names, { armed, modes, network = 'mainnet' }) {
    const args = (armed ? ['--require', support('size_limit_preload.js')] : []).concat(support('oversize_modes_child.js'), names);
    const r = spawnSync(process.execPath, args,
        { encoding: 'utf8', timeout: 50000, env: { ...process.env, XVM_TEST_MODES: modes, XVM_TEST_NETWORK: network } });
    const line = (r.stdout || '').split('\n').find((l) => l.startsWith('@@'));
    assert.ok(line, 'the child ended early: ' + (r.signal || r.status) + ' ' + String(r.stderr).slice(-400));
    return Object.entries(JSON.parse(line.slice(2)));
}

(HAVE_IVM ? describe : describe.skip)('process_executor: a contract too large to compile once metered', function () {
    this.timeout(60000);

    it('ends with the same result in process, in a worker and in the simulator once the limit is armed', function () {
        const names = ['ARROWS_1105', 'SPLITS_HOSTS', 'ABORTS_WORKER'];
        const seen = runModes(names, { armed: true, modes: 'in-process,subprocess' });
        assert.strictEqual(seen.length, 4);
        for (const [mode, out] of seen) {
            for (const name of names) {
                const { gasUsed, ...rest } = out[name];
                assert.deepStrictEqual(rest, { success: false, error: REFUSED, returnValue: null,
                    stateChanges: [], stateDeletes: [], emittedActions: [], logs: [] }, mode + ' ' + name);
                assert.ok(gasUsed > 0 && gasUsed < 1000, mode + ' ' + name + ' gas ' + gasUsed);
                assert.strictEqual(gasUsed, seen[0][1][name].gasUsed, mode + ' ' + name);
            }
            assert.strictEqual(out.next, '1', mode + ': the next contract must run');
        }
    });

    // One child per group: metering the longest of these takes seconds a run on a busy host.
    for (const ends of [
        { ARROWS_232: /^out_of_gas/, ARROWS_270: null, ARROWS_1105: REFUSED, SPLITS_HOSTS: REFUSED },
        { FUNCTIONS_4K: /^out_of_gas/, FUNCTIONS_16K: REFUSED },
        { FUNCTIONS_64K: REFUSED, ABORTS_WORKER: /^out_of_gas/ },
        { AT_LIMIT: /^out_of_gas/, OVER_LIMIT: REFUSED },
    ]) it('ends the same way in every mode with the memory and depth rules armed too: ' + Object.keys(ends).join(', '), function () {
        const seen = runModes(Object.keys(ends), { armed: false, modes: 'in-process,subprocess', network: 'regtest' });
        assert.strictEqual(seen.length, 4);
        for (const [mode, out] of seen) {
            for (const [name, end] of Object.entries(ends)) {
                const r = out[name], label = mode + ' ' + name + ' ' + JSON.stringify(r);
                assert.strictEqual(r.halt, undefined, label);
                if (end instanceof RegExp) assert.match(r.error, end, label); else assert.strictEqual(r.error, end, label);
                assert.strictEqual(r.gasUsed < out.prices[name] + 1000, end === REFUSED, label);
                assert.deepStrictEqual(r, seen[0][1][name], label);
            }
            assert.strictEqual(out.next, '1', mode + ': the next contract must run');
        }
    });

    it('a lost isolate halts in every mode below the activation, and is never stored', function () {
        for (const [mode, out] of runModes(['ARROWS_1105'], { armed: false, modes: 'in-process,subprocess' })) {
            assert.strictEqual(out.ARROWS_1105.halt, 'EXECUTOR_UNAVAILABLE', mode + ' ' + JSON.stringify(out.ARROWS_1105));
            assert.match(out.ARROWS_1105.message, /^wrapper compilation failed: Isolate was disposed/);
            assert.strictEqual(out.next, '1', mode + ': the next contract must run');
        }
    });

    it('below the activation the contracts hosts disagree on halt or give the result their CPU has always given', function () {
        const halted = (r) => r.halt === 'EXECUTOR_UNAVAILABLE' && /Isolate was disposed/.test(r.message);
        for (const [mode, out] of runModes(['SPLITS_HOSTS', 'ABORTS_WORKER'], { armed: false, modes: 'subprocess' })) {
            const [split, aborts] = [out.SPLITS_HOSTS, out.ABORTS_WORKER];
            assert.ok(halted(split) || (/^error: Code generation from strings disallowed/.test(split.error) && split.gasUsed < 1000),
                mode + ' ' + JSON.stringify(split));
            assert.ok(halted(aborts) || (/^out_of_resource: execution host terminated/.test(aborts.error) &&
                aborts.gasUsed === GAS_CEILING), mode + ' ' + JSON.stringify(aborts));
            assert.strictEqual(out.next, '1', mode + ': the next contract must run');
        }
    });
});
