// @ts-nocheck
//
// Copyright (c) 2025-2026 Dankest, LLC
// SPDX-License-Identifier: AGPL-3.0-or-later

'use strict';

const assert = require('assert');
const {
    ADDRESS_PARAMS,
    PAYABLE_ADDRESS_VECTORS,
    isPayableAddress,
} = require('../../../src/protocol/payable_address.js');

describe('native payment-address validator', function () {
    it('keeps the chain parameters and conformance rows frozen', function () {
        assert.ok(Object.isFrozen(ADDRESS_PARAMS));
        assert.ok(Object.isFrozen(PAYABLE_ADDRESS_VECTORS));
        assert.strictEqual(PAYABLE_ADDRESS_VECTORS.length, 9);
        for (const row of PAYABLE_ADDRESS_VECTORS) {
            assert.ok(row.valid.p2pkh && row.valid.p2sh, row.coin + ':' + row.network + ' base58 families');
            assert.ok(row.invalid.corruptedChecksum, row.coin + ':' + row.network + ' checksum negative');
            if (ADDRESS_PARAMS[row.coin][row.network].hrp) {
                assert.ok(row.valid.witnessV0 && row.valid.witnessV1,
                    row.coin + ':' + row.network + ' witness families');
                assert.ok(row.invalid.corruptedWitnessChecksum,
                    row.coin + ':' + row.network + ' witness checksum negative');
            }
        }
    });

    it('accepts and rejects every shared coin and network vector', function () {
        for (const row of PAYABLE_ADDRESS_VECTORS) {
            for (const address of Object.values(row.valid)) {
                assert.strictEqual(isPayableAddress(address, row.coin, row.network), true,
                    row.coin + ':' + row.network + ' valid ' + address);
            }
            for (const address of Object.values(row.invalid)) {
                assert.strictEqual(isPayableAddress(address, row.coin, row.network), false,
                    row.coin + ':' + row.network + ' invalid ' + address);
            }
        }
    });

    it('fails closed on unknown chains, networks and empty values', function () {
        assert.strictEqual(isPayableAddress('1XChainBurnAddressXXXXXXXXXbRsd2N', 'ETH', 'mainnet'), false);
        assert.strictEqual(isPayableAddress('1XChainBurnAddressXXXXXXXXXbRsd2N', 'BTC', 'devnet'), false);
        assert.strictEqual(isPayableAddress('', 'BTC', 'mainnet'), false);
        assert.strictEqual(isPayableAddress(null, 'BTC', 'mainnet'), false);
    });
});
