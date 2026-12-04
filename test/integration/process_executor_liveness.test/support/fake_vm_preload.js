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
 **********************************************************************/
// Supply a forked worker an isolate-free VM, so it reaches ready without the real VM load;
// vm-worker.js, its IPC frames, the ready signal and the exit stay real.
// Answer a quick contract only, so a kill mid-execution never races a reply.
// @ts-nocheck
if (process.env.XVM_TEST_FAKE_VM === '1') {
    const Module = require('module');
    const path = require('path');
    const { isHostFaultHaltActive } =
        require('../../../../src/index/host_fault_halt_heights.js');
    const { pkg3CoinFromAddress } = require('../../../../src/index/runtime/activations.js');
    const workerPath = path.resolve(__dirname, '../../../../src/vm-worker.js');
    const indexPath = path.resolve(__dirname, '../../../../src/index.js');
    const load = Module._load;

    class FakeVM {
        beginBlock() {}
        endBlock() {}
        execute(opts) {
            const m = /return '(r\d+)';/.exec((opts && opts.code) || '');
            if (!m) return new Promise(() => {});
            return Promise.resolve({
                success: true, error: null, gasUsed: 1, returnValue: JSON.stringify(m[1]),
                stateChanges: [], stateDeletes: [], emittedActions: [], logs: []
            });
        }
    }

    FakeVM.isHostFaultHaltActive = isHostFaultHaltActive;
    FakeVM.pkg3CoinFromAddress = pkg3CoinFromAddress;

    Module._load = function fakeVmLoad(request, parent, isMain) {
        if (parent && parent.filename === workerPath &&
            Module._resolveFilename(request, parent, isMain) === indexPath) return FakeVM;
        return load.apply(this, arguments);
    };
}
