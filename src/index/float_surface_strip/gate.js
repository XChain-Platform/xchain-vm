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
 * Float typed-array and DataView surface strip activation.
 ********************************************************************/
// @ts-nocheck

const FLOAT_SURFACE_STRIP_ACTIVATION = Object.seal({
    mainnet: null,
    testnet: null,
    regtest: 0,
});

function isFloatSurfaceStripActive(network, blockTime) {
    const gate = FLOAT_SURFACE_STRIP_ACTIVATION[network];
    return Number.isFinite(gate) &&
        (gate === 0 || (Number.isFinite(blockTime) && blockTime >= gate));
}

module.exports = {
    FLOAT_SURFACE_STRIP_ACTIVATION,
    isFloatSurfaceStripActive,
};
