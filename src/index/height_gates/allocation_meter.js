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
 * Static allocation and closure metering activation
 ********************************************************************/
'use strict';

const { resolveRegtestGenesisHeightGate } = require('./regtest_genesis.js');

const ALLOCATION_METER_ACTIVATION = Object.freeze({
    'BTC:mainnet': 982200, 'LTC:mainnet': 3238700, 'DOGE:mainnet': 6519700,
    'BTC:testnet': 168720, 'LTC:testnet': 5175540, 'DOGE:testnet': 68215100,
});

function isAllocationMeterActive(network, coin, blockHeight) {
    return resolveRegtestGenesisHeightGate(
        ALLOCATION_METER_ACTIVATION, network, coin, blockHeight);
}

module.exports = { ALLOCATION_METER_ACTIVATION, isAllocationMeterActive };
