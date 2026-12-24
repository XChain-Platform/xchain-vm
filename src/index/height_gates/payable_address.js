/*********************************************************************
 *
 * Copyright (c) 2025-2026 Dankest, LLC
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 **********************************************************************
 * Activation for the contract-visible native payment-address validator.
 ********************************************************************/

'use strict';

const { resolveRegtestGenesisHeightGate } = require('./regtest_genesis.js');
const { ADDRESS_PARAMS } = require('../../protocol/payable_address.js');

const VM_PAYABLE_ADDRESS_ACTIVATION = Object.freeze({
    'BTC:mainnet': 982200, 'LTC:mainnet': 3238700, 'DOGE:mainnet': 6519700,
    'BTC:testnet': 168720, 'LTC:testnet': 5175540, 'DOGE:testnet': 68215100,
});

function isVmPayableAddressActive(network, coin, blockHeight) {
    if (!Object.hasOwn(ADDRESS_PARAMS, coin)) return false;
    const height = Number(blockHeight);
    if (!Number.isFinite(height) || height < 0) return false;
    return resolveRegtestGenesisHeightGate(
        VM_PAYABLE_ADDRESS_ACTIVATION, network, coin, height);
}

module.exports = { VM_PAYABLE_ADDRESS_ACTIVATION, isVmPayableAddressActive };
