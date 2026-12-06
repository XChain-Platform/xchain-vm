/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * This file is part of XChain Platform. Licensed under the GNU Affero
 * General Public License v3.0 or later; see LICENSE.md.
 *
 ********************************************************************/
// @ts-nocheck

// Activation for the toString size meter. Mainnet and regtest run the rule from
// genesis, while testnet arms at the block time in its row below. Unknown networks
// resolve like mainnet.
const TOSTRING_SIZE_METER_GATE_BLOCK_TIME = 0;
const TOSTRING_SIZE_METER_ACTIVATION = Object.seal({
    mainnet: 0,
    testnet: 1792454400,
    regtest: 0,
});

function toStringSizeMeterGateTime(network) {
    const gate = TOSTRING_SIZE_METER_ACTIVATION[network];
    return Number.isFinite(gate) ? gate : TOSTRING_SIZE_METER_ACTIVATION.mainnet;
}

function isToStringSizeMeterActive(network, blockTime) {
    const gate = toStringSizeMeterGateTime(network);
    return gate === 0 || (Number.isFinite(blockTime) && blockTime >= gate);
}

module.exports = {
    TOSTRING_SIZE_METER_GATE_BLOCK_TIME,
    TOSTRING_SIZE_METER_ACTIVATION,
    toStringSizeMeterGateTime,
    isToStringSizeMeterActive,
};
