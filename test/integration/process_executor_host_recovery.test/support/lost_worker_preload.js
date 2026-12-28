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
// Preload for a host-recovery worker: abort the process on the executions XVM_TEST_ABORT names.
// first:    only the first worker aborts, as when a host runs short once
// starved:  every worker aborts, and the host has no memory to spare
// contract: every worker that runs a source holding ABORTS_ITS_WORKER aborts, on a healthy host
// @ts-nocheck
const fs = require('fs');
const mode = process.env.XVM_TEST_ABORT;
if (mode) {
    const XChainVM = require('../../../../src/index.js');
    const execute = XChainVM.prototype.execute;
    XChainVM.prototype.execute = function (opts) {
        let abort = mode === 'starved' || (mode === 'contract' && opts.code.includes('ABORTS_ITS_WORKER'));
        // Creating the marker file succeeds in exactly one worker.
        if (mode === 'first') {
            try { fs.closeSync(fs.openSync(process.env.XVM_TEST_ABORT_MARK, 'wx')); abort = true; } catch (e) { abort = false; }
        }
        if (abort) process.abort();
        return execute.call(this, opts);
    };
    if (mode === 'starved') {
        const RealArrayBuffer = globalThis.ArrayBuffer;
        globalThis.ArrayBuffer = new Proxy(RealArrayBuffer, {
            construct(target, args, newTarget) {
                if (args[0] >= 256 * 1024 * 1024) throw new RangeError('Array buffer allocation failed');
                return Reflect.construct(target, args, newTarget === globalThis.ArrayBuffer ? target : newTarget);
            }
        });
    }
}
