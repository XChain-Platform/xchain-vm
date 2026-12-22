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
// run keeps its state and emissions. Live networks stay unarmed until an
// operator selects heights; regtest runs the rule from genesis.
// MUST equal the indexer return_oversize_heights registry row. Arming only one
// side changes consensus outcomes and forks the chain.
const RETURN_OVERSIZE_ACTIVATION = Object.freeze({
    'BTC:mainnet':  null,
    'LTC:mainnet':  null,
    'DOGE:mainnet': null,
    'BTC:testnet':  null,
    'LTC:testnet':  null,
    'DOGE:testnet': null,
});

function isReturnOversizeActive(network, coin, blockHeight) {
    return resolveRegtestGenesisHeightGate(
        RETURN_OVERSIZE_ACTIVATION, network, coin, blockHeight);
}

module.exports = { RETURN_OVERSIZE_ACTIVATION, isReturnOversizeActive };
