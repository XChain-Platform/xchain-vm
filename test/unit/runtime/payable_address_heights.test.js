// @ts-nocheck
//
// Copyright (c) 2025-2026 Dankest, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

'use strict';

const assert = require('assert');
const {
    VM_PAYABLE_ADDRESS_ACTIVATION,
    isVmPayableAddressActive,
} = require('../../../src/index/height_gates/payable_address.js');

describe('VM payable-address activation', function () {
    it('is frozen and unarmed on every live-network chain', function () {
        assert.ok(Object.isFrozen(VM_PAYABLE_ADDRESS_ACTIVATION));
        for (const coin of ['BTC', 'LTC', 'DOGE']) {
            assert.strictEqual(VM_PAYABLE_ADDRESS_ACTIVATION[coin + ':mainnet'], null);
            assert.strictEqual(VM_PAYABLE_ADDRESS_ACTIVATION[coin + ':testnet'], null);
            assert.strictEqual(isVmPayableAddressActive('mainnet', coin, 999999999), false);
            assert.strictEqual(isVmPayableAddressActive('testnet', coin, 999999999), false);
        }
    });

    it('is active from regtest genesis and fails closed for unknown inputs', function () {
        for (const coin of ['BTC', 'LTC', 'DOGE']) {
            assert.strictEqual(isVmPayableAddressActive('regtest', coin, 0), true);
        }
        assert.strictEqual(isVmPayableAddressActive('devnet', 'BTC', 0), false);
        assert.strictEqual(isVmPayableAddressActive('regtest', 'ETH', 0), false);
        assert.strictEqual(isVmPayableAddressActive('regtest', 'BTC', NaN), false);
    });
});
