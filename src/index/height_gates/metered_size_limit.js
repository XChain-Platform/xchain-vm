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
    'BTC:mainnet':  null,
    'LTC:mainnet':  null,
    'DOGE:mainnet': null,
    'BTC:testnet':  null,
    'LTC:testnet':  null,
    'DOGE:testnet': null,
});

function isMeteredSizeLimitActive(network, coin, blockHeight) {
    return resolveRegtestGenesisHeightGate(
        METERED_SIZE_LIMIT_ACTIVATION, network, coin, blockHeight);
}

module.exports = { METERED_SIZE_LIMIT_ACTIVATION, isMeteredSizeLimitActive };
