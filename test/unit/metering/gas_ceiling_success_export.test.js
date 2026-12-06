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
 **********************************************************************/
// @ts-nocheck

const assert = require('assert');
const vmModule = require('../../../src/index.js');
const GasTracker = require('../../../src/gas.js');

describe('gas-ceiling success gate on the module surface', function () {
    it('exposes the activation map and predicate the tracker owns', function () {
        assert.strictEqual(vmModule.GAS_CEILING_SUCCESS_ACTIVATION, GasTracker.GAS_CEILING_SUCCESS_ACTIVATION);
        assert.strictEqual(vmModule.isGasCeilingSuccessActive, GasTracker.isGasCeilingSuccessActive);
    });

    it('resolves per network from the exported predicate', function () {
        const armed = vmModule.GAS_CEILING_SUCCESS_ACTIVATION.testnet;
        assert.ok(Number.isSafeInteger(armed) && armed > 1, 'testnet armed block time');
        assert.deepStrictEqual({ ...vmModule.GAS_CEILING_SUCCESS_ACTIVATION }, { mainnet: 0, testnet: armed, regtest: 0 });
        assert.strictEqual(vmModule.isGasCeilingSuccessActive('regtest', 0), true);
        assert.strictEqual(vmModule.isGasCeilingSuccessActive('mainnet', 4000000000), true);
        for (const net of ['nosuchnet', undefined]) {
            assert.strictEqual(vmModule.isGasCeilingSuccessActive(net, 4000000000), false, String(net));
        }
        assert.strictEqual(vmModule.isGasCeilingSuccessActive('testnet', 1), false);
        assert.strictEqual(vmModule.isGasCeilingSuccessActive('testnet', armed - 1), false);
        assert.strictEqual(vmModule.isGasCeilingSuccessActive('testnet', armed), true);
        assert.strictEqual(vmModule.isGasCeilingSuccessActive('testnet', 4000000000), true);
    });
});
