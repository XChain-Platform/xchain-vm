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
    'BTC:mainnet': 982272,
    'LTC:mainnet': 3238988,
    'DOGE:mainnet': 6520420,
    'BTC:testnet': 169121,
    'LTC:testnet': 5206175,
    'DOGE:testnet': 68219171,
});

function isVmPayableAddressActive(network, coin, blockHeight) {
    if (!Object.hasOwn(ADDRESS_PARAMS, coin)) return false;
    const height = Number(blockHeight);
    if (!Number.isFinite(height) || height < 0) return false;
    return resolveRegtestGenesisHeightGate(
        VM_PAYABLE_ADDRESS_ACTIVATION, network, coin, height);
}

module.exports = { VM_PAYABLE_ADDRESS_ACTIVATION, isVmPayableAddressActive };
