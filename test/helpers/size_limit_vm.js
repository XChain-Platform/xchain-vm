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
 * A private copy of the VM with the metered size limit on or off for every network. It is
 * the one engine rule that runs in this process, so a test can read the caches it uses.
 ********************************************************************/
'use strict';

const path = require('path');

const SRC = path.join(__dirname, '..', '..', 'src');

// Load the copy, with this one activation on for every network when armed.
function loadVm(armed) {
    const ours = Object.keys(require.cache).filter((k) => k.startsWith(SRC + path.sep));
    const saved = ours.map((k) => [k, require.cache[k]]);
    for (const k of ours) delete require.cache[k];
    try {
        const gate = require(path.join(SRC, 'index', 'height_gates', 'metered_size_limit.js'));
        if (armed) gate.isMeteredSizeLimitActive = () => true;
        return require(path.join(SRC, 'index.js'));
    } finally {
        for (const k of Object.keys(require.cache)) if (k.startsWith(SRC + path.sep)) delete require.cache[k];
        for (const [k, m] of saved) require.cache[k] = m;
    }
}

module.exports = { loadVm };
