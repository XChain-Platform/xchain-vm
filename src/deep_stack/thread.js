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
 * Deep stack: thread
 *
 * Starts a script on a thread with the stack limits.js gives. The engine reads its
 * stack flag when an isolate is made, so this runs only in a process of its own.
 ********************************************************************/
'use strict';

const v8 = require('v8');
const { Worker } = require('worker_threads');
const { THREAD_STACK_MB, CONTRACT_STACK_KB, ROLE } = require('./limits.js');

function startDeepThread(script, options) {
    v8.setFlagsFromString('--stack-size=' + CONTRACT_STACK_KB);
    return new Worker(script, Object.assign({}, options, {
        workerData: { role: ROLE }, resourceLimits: { stackSizeMb: THREAD_STACK_MB },
    }));
}

module.exports = { startDeepThread };
