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
 * Runs a script on the thread contracts get under the native depth rule:
 *
 *   node run_script.js <script> [arguments]
 *   node run_script.js -e <source> [arguments]
 *
 * For a script that changes or inspects the engine in its own process. On this thread
 * the VM runs a contract where it is, on the stack it has in production. The script sees
 * its own arguments, its output and exit code pass through, and so do its messages.
 ********************************************************************/
'use strict';

const path = require('path');
const { startDeepThread } = require('../../../src/deep_stack/thread.js');

const inline = process.argv[2] === '-e';
const [script, ...argv] = process.argv.slice(inline ? 3 : 2);
const thread = startDeepThread(inline ? script : path.resolve(script), { argv, eval: inline });
thread.on('message', (message) => { if (process.send) process.send(message); });
thread.on('error', (error) => { console.error(error.stack || error.message); process.exitCode = 1; });
thread.on('exit', (code) => {
    process.exitCode = process.exitCode || code;
    if (process.connected) process.disconnect();
});
process.on('disconnect', () => process.exit());
