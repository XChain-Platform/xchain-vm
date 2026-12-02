/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * This file is part of XChain Platform. Licensed under the GNU Affero
 * General Public License v3.0 or later; see LICENSE.md.
 *
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const XChainVM = require('../../../src/index.js');
const activation = require('../../../src/index/tostring_size_meter.js');

describe('toString size meter public activation', function () {
    const mainnetArmed = 0;

    it('re-exports the authored activation module without copying its values', function () {
        for (const name of [
            'TOSTRING_SIZE_METER_GATE_BLOCK_TIME',
            'TOSTRING_SIZE_METER_ACTIVATION',
            'toStringSizeMeterGateTime',
            'isToStringSizeMeterActive',
        ]) assert.strictEqual(XChainVM[name], activation[name], name);
    });

    it('arms mainnet and regtest from genesis and testnet at its v0.25.0 instant', function () {
        // The v0.25.0 cut arms testnet at block time 1792454400.
        const testnetArmed = 1792454400;
        assert.strictEqual(XChainVM.TOSTRING_SIZE_METER_GATE_BLOCK_TIME, mainnetArmed);
        assert.ok(Object.isSealed(XChainVM.TOSTRING_SIZE_METER_ACTIVATION));
        assert.deepStrictEqual(XChainVM.TOSTRING_SIZE_METER_ACTIVATION, {
            mainnet: mainnetArmed,
            testnet: testnetArmed,
            regtest: 0,
        });
        assert.strictEqual(XChainVM.isToStringSizeMeterActive('regtest', 0), true);
        assert.strictEqual(XChainVM.isToStringSizeMeterActive('mainnet', 4000000000), true);
        assert.strictEqual(XChainVM.isToStringSizeMeterActive('mainnet', NaN), true);
        assert.strictEqual(XChainVM.isToStringSizeMeterActive('testnet', testnetArmed - 1), false);
        assert.strictEqual(XChainVM.isToStringSizeMeterActive('testnet', testnetArmed), true);
    });

    it('resolves unknown networks like armed mainnet', function () {
        for (const network of ['unknown', '', undefined, null]) {
            assert.strictEqual(XChainVM.toStringSizeMeterGateTime(network), mainnetArmed, String(network));
            assert.strictEqual(XChainVM.isToStringSizeMeterActive(network, 4000000000), true, String(network));
        }
    });
});
