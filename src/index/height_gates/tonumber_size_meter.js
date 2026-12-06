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
 ********************************************************************/
// @ts-nocheck

// Arm numeric coercion metering from genesis on mainnet and at the release
// instant on testnet; keep unknown networks unarmed and regtest at genesis.
const TONUMBER_SIZE_METER_ACTIVATION = Object.seal({
    mainnet: 0,
    testnet: 1796644800,
    regtest: 0,
});

function isToNumberSizeMeterActive(network, blockTime) {
    const gate = TONUMBER_SIZE_METER_ACTIVATION[network];
    return Number.isFinite(gate) &&
        (gate === 0 || (Number.isFinite(blockTime) && blockTime >= gate));
}

module.exports = {
    TONUMBER_SIZE_METER_ACTIVATION,
    isToNumberSizeMeterActive,
};
