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
 * XChain VM Process Executor: host check
 *
 * Run by a worker before it repeats an execution that lost its first worker. A
 * host that passes has the memory for any contract, so a second loss is the
 * contract's own doing.
 ********************************************************************/
// @ts-nocheck

const ivm = require('isolated-vm');
const { HostFaultError } = require('../errors.js');

// Several times the heap of any run this check guards. Runs under the allocation meter have
// a larger one, but they are held by the deep stack worker, which is never repeated.
const CHECK_HEAP_MB = 112;
// Address space the check must still find free beside that isolate: several
// times what the engine reserves and a run may use. It is asked for, never written to.
const HEADROOM_BYTES = 512 * 1024 * 1024;

// Throw HostFaultError when this host cannot supply what a contract run may need. A
// host far too short kills the worker here instead, which the parent reads the same way.
function assertHostCanRun() {
    let isolate = null;
    try {
        isolate = new ivm.Isolate({ memoryLimit: CHECK_HEAP_MB });
        const context = isolate.createContextSync();
        isolate.compileScriptSync('1 + 1').runSync(context);
        // Moving the buffer to a zero length gives its memory back at once.
        new ArrayBuffer(HEADROOM_BYTES).transfer(0);
    } catch (e) {
        throw new HostFaultError('host cannot supply the memory a contract may need: ' + e.message);
    } finally {
        if (isolate && !isolate.isDisposed) isolate.dispose();
    }
}

module.exports = { assertHostCanRun };
