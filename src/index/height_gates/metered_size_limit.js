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
 * Refusal activation for a contract too large to compile once metered
 ********************************************************************/
'use strict';

const { resolveRegtestGenesisHeightGate } = require('./regtest_genesis.js');

// Once active, a contract whose metered text is over the engine's limit ends with one
// fixed error before it is compiled. Below it such a contract halts the block or
// settles as a lost worker. Arm it no later than a chain's first contract block.
// MUST equal the indexer metered_size_limit_heights registry row.
const METERED_SIZE_LIMIT_ACTIVATION = Object.freeze({
    'BTC:mainnet': 982272,
    'LTC:mainnet': 3238988,
    'DOGE:mainnet': 6520420,
    'BTC:testnet': 169121,
    'LTC:testnet': 5206175,
    'DOGE:testnet': 68219171,
});

function isMeteredSizeLimitActive(network, coin, blockHeight) {
    return resolveRegtestGenesisHeightGate(
        METERED_SIZE_LIMIT_ACTIVATION, network, coin, blockHeight);
}

module.exports = { METERED_SIZE_LIMIT_ACTIVATION, isMeteredSizeLimitActive };
