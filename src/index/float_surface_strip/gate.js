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

// Live from genesis on mainnet; testnet arms at block time 1796644800, sized
// 2026-12-05 from the 01:37Z capture: a 16 h roll plus 6 h margin plus a 1.95 h
// testnet header lead, rounded up to the hour; regtest runs from genesis.
const FLOAT_SURFACE_STRIP_ACTIVATION = Object.seal({
    mainnet: 0,
    testnet: 1796644800,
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
