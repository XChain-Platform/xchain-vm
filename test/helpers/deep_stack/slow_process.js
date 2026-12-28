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
 **********************************************************************
 * Slows a child process as a starved host would: it is stopped for a share of every tenth of
 * a second. The caller gets a function that lets it run freely again.
 ********************************************************************/
'use strict';

const PERIOD_MS = 100;

function slowProcess(child, share) {
    let timer = null, over = false;
    const stop = () => { if (!over && child.kill('SIGSTOP')) timer = setTimeout(go, PERIOD_MS * share); };
    const go = () => { child.kill('SIGCONT'); if (!over) timer = setTimeout(stop, PERIOD_MS * (1 - share)); };
    stop();
    return () => { over = true; clearTimeout(timer); child.kill('SIGCONT'); };
}

module.exports = { slowProcess };
