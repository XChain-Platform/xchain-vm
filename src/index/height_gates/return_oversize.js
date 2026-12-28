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
 * Suppress-and-flag activation for oversized contract returns
 ********************************************************************/
'use strict';

const { resolveRegtestGenesisHeightGate } = require('./regtest_genesis.js');

// Once active, a serialized return over the VM limit is replaced by null and
// marked returnOversize instead of being cut into invalid JSON. The successful
// run keeps its state and emissions. Public networks use the coordinated v1.0.13
// heights; regtest runs the rule from genesis.
// MUST equal the indexer return_oversize_heights registry row. Arming only one
// side changes consensus outcomes and forks the chain.
const RETURN_OVERSIZE_ACTIVATION = Object.freeze({
    'BTC:mainnet': 982272,
    'LTC:mainnet': 3238988,
    'DOGE:mainnet': 6520420,
    'BTC:testnet': 169121,
    'LTC:testnet': 5206175,
    'DOGE:testnet': 68219171,
});

function isReturnOversizeActive(network, coin, blockHeight) {
    return resolveRegtestGenesisHeightGate(
        RETURN_OVERSIZE_ACTIVATION, network, coin, blockHeight);
}

module.exports = { RETURN_OVERSIZE_ACTIVATION, isReturnOversizeActive };
