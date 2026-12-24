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
 * Deep stack: worker entry
 *
 * Forked by the process executor in place of vm-worker.js for executions under the
 * native depth rule. Runs vm-worker.js on the deep thread and passes frames between
 * it and the parent. A thread that cannot start or that ends takes this process with
 * it, so the parent sees one death, and a death here is never a contract outcome.
 ********************************************************************/
'use strict';

const path = require('path');
const { startDeepThread } = require('./thread.js');

const thread = startDeepThread(path.join(__dirname, '..', 'vm-worker.js'));

// Forward each frame; a send the parent no longer reads is dropped.
process.on('message', (msg) => thread.postMessage(msg));
thread.on('message', (msg) => {
    if (!process.connected) return;
    try { process.send(msg, undefined, () => {}); } catch (e) { /* parent gone */ }
});
thread.on('error', (error) => { process.stderr.write('[VM DEEP STACK] ' + error.message + '\n'); process.exit(1); });
thread.on('exit', (code) => process.exit(code || 1));

// The parent alone ends this process, as it does vm-worker.js.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => {});
// With the parent gone, an exit would tear the thread down under its isolates and abort.
process.on('disconnect', () => process.kill(process.pid, 'SIGKILL'));
