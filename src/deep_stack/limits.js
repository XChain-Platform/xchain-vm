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
 * Deep stack: sizes and role
 *
 * Under the native depth rule a contract runs on a thread whose stack is given here,
 * not by the host: the thread is created with THREAD_STACK_MB and the engine may use
 * CONTRACT_STACK_KB of it. The rest is for host calls made from the deepest frame.
 * Keep the two together: a limit above the memory behind it crashes the process.
 ********************************************************************/
'use strict';

const { isMainThread, workerData } = require('worker_threads');

const THREAD_STACK_MB = 64;
const CONTRACT_STACK_KB = 56 * 1024;
const ROLE = 'xchain-deep-stack';

// True on the thread worker.js starts, the one place a contract runs under the rule.
const onDeepStack = () => !isMainThread && workerData !== null && typeof workerData === 'object' && workerData.role === ROLE;

module.exports = { THREAD_STACK_MB, CONTRACT_STACK_KB, ROLE, onDeepStack };
