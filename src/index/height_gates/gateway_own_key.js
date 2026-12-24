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

// Contract gateway own-key reads change contract-visible values. Public networks
// use the v1.0.13 instants, and regtest exercises the corrected rule from genesis.
const GATEWAY_OWN_KEY_ACTIVATION = Object.seal({
    mainnet: 1798588800,
    testnet: 1798372800,
    regtest: 0,
});

function isGatewayOwnKeyActive(network, blockTime) {
    const gate = GATEWAY_OWN_KEY_ACTIVATION[network];
    return Number.isFinite(gate) &&
        (gate === 0 || (Number.isFinite(blockTime) && blockTime >= gate));
}

module.exports = { GATEWAY_OWN_KEY_ACTIVATION, isGatewayOwnKeyActive };
