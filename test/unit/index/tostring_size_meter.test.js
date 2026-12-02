// @ts-nocheck
//
// Copyright © 2025–2026 Dankest, LLC
// Based on XChain Platform by Dankest, LLC – https://dankest.llc
//
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// This file is part of XChain Platform. Licensed under the GNU Affero
// General Public License v3.0 or later; see LICENSE.md. A commercial
// license (without AGPL source-disclosure terms) is available -
// contact legal@dankest.llc.

const assert = require('assert');
const {
    TOSTRING_SIZE_METER_GATE_BLOCK_TIME,
    TOSTRING_SIZE_METER_ACTIVATION,
    toStringSizeMeterGateTime,
    isToStringSizeMeterActive,
} = require('../../../src/index/tostring_size_meter.js');

describe('toString size meter activation', function () {
    const mainnetArmed = 0;

    // The v0.25.0 cut arms testnet at block time 1792454400.
    const testnetArmed = 1792454400;

    it('exports the armed scalar and sealed network activation map', function () {
        assert.strictEqual(TOSTRING_SIZE_METER_GATE_BLOCK_TIME, mainnetArmed);
        assert.strictEqual(Object.isSealed(TOSTRING_SIZE_METER_ACTIVATION), true);
        assert.deepStrictEqual(TOSTRING_SIZE_METER_ACTIVATION, {
            mainnet: mainnetArmed,
            testnet: testnetArmed,
            regtest: 0,
        });
    });

    it('resolves known network gate times', function () {
        assert.strictEqual(toStringSizeMeterGateTime('mainnet'), mainnetArmed);
        assert.strictEqual(toStringSizeMeterGateTime('testnet'), testnetArmed);
        assert.strictEqual(toStringSizeMeterGateTime('regtest'), 0);
    });

    it('resolves unknown and missing networks like mainnet', function () {
        for (const network of ['unknown', '', undefined, null]) {
            assert.strictEqual(toStringSizeMeterGateTime(network), mainnetArmed, String(network));
        }
    });

    it('arms regtest from genesis regardless of the supplied block time', function () {
        for (const blockTime of [undefined, NaN, -1, 0, 9999999999]) {
            assert.strictEqual(isToStringSizeMeterActive('regtest', blockTime), true, String(blockTime));
        }
    });

    it('arms mainnet and its fallback networks from genesis', function () {
        for (const network of ['mainnet', 'unknown', undefined]) {
            assert.strictEqual(isToStringSizeMeterActive(network, undefined), true, String(network));
            assert.strictEqual(isToStringSizeMeterActive(network, -1), true, String(network));
        }
    });

    it('arms testnet only at or after its gate', function () {
        assert.strictEqual(isToStringSizeMeterActive('testnet', testnetArmed - 1), false);
        assert.strictEqual(isToStringSizeMeterActive('testnet', testnetArmed), true);
        assert.strictEqual(isToStringSizeMeterActive('testnet', testnetArmed + 1), true);
    });

    it('rejects non-finite block times for the scheduled testnet gate', function () {
        for (const blockTime of [undefined, null, NaN, Infinity, -Infinity, String(testnetArmed)]) {
            assert.strictEqual(isToStringSizeMeterActive('testnet', blockTime), false, String(blockTime));
        }
    });
});
