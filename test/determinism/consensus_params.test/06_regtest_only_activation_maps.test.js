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
 ********************************************************************/
// @ts-nocheck

// Activations that run on regtest and mainnet from genesis and are armed on testnet at
// the release cut that named them. Arming or re-pinning one moves consensus
// output, so a change here is a release event, never a drive-by edit.

const assert = require('assert');
const vm = require('../../../src/index.js');

const COIN_KEYS = ['BTC:mainnet', 'LTC:mainnet', 'DOGE:mainnet', 'BTC:testnet', 'LTC:testnet', 'DOGE:testnet'];

// The v0.24.0 cut arms each testnet chain at these heights; mainnet runs from genesis.
const V0240_TESTNET = { BTC: 156908, LTC: 4927400, DOGE: 68005165 };
// The v0.25.0 cut arms the maps that landed after v0.24.0 at these heights.
const V0250_TESTNET = { BTC: 157073, LTC: 4928460, DOGE: 68009330 };

// A per-coin height map: the six keys in order, frozen, every mainnet entry 0, on from
// genesis on regtest and mainnet, and on testnet from its armed height.
function assertCoinMapTestnetArmed(map, isActive, TESTNET = V0240_TESTNET) {
    assert.deepStrictEqual(Object.keys(map), COIN_KEYS);
    assert.ok(Object.isFrozen(map));
    for (const key of COIN_KEYS) {
        const [coin, network] = key.split(':');
        assert.strictEqual(map[key], network === 'testnet' ? TESTNET[coin] : 0, key);
    }
    assert.strictEqual(isActive('regtest', 'BTC', 0), true);
    for (const coin of ['BTC', 'LTC', 'DOGE']) {
        assert.strictEqual(isActive('mainnet', coin, 0), true, `${coin}:mainnet at genesis`);
        assert.strictEqual(isActive('mainnet', coin, 1e9), true, `${coin}:mainnet`);
        assert.strictEqual(isActive('testnet', coin, TESTNET[coin] - 1), false, `${coin}:testnet below`);
        assert.strictEqual(isActive('testnet', coin, TESTNET[coin]), true, `${coin}:testnet at`);
    }
}

// A per-network block-time map: sealed, regtest and mainnet at 0, testnet armed.
function assertTimeMapTestnetArmed(map, isActive) {
    // The v0.24.0 cut arms testnet at its shared change instant; mainnet runs from genesis.
    assert.deepStrictEqual(map, { mainnet: 0, testnet: 1792303200, regtest: 0 });
    assert.ok(Object.isSealed(map));
    for (const [network, t, on] of [['regtest', 0, true], ['mainnet', 0, true], ['mainnet', 4102444800, true],
        ['testnet', 1792303199, false], ['testnet', 1792303200, true],
        ['unknown', 4102444800, false], [undefined, 4102444800, false]])
        assert.strictEqual(isActive(network, t), on, `${network}@${t}`);
}

function assertCoinMapV1013Armed(map, isActive) {
    const heights = {
        mainnet: { BTC: 982272, LTC: 3238988, DOGE: 6520420 },
        testnet: { BTC: 169121, LTC: 5206175, DOGE: 68219171 },
    };
    assert.deepStrictEqual(Object.keys(map), COIN_KEYS);
    assert.ok(Object.isFrozen(map));
    assert.strictEqual(isActive('regtest', 'BTC', 0), true);
    for (const coin of ['BTC', 'LTC', 'DOGE']) {
        for (const network of ['mainnet', 'testnet']) {
            const height = heights[network][coin];
            assert.strictEqual(map[coin + ':' + network], height, coin + ':' + network);
            assert.strictEqual(isActive(network, coin, height - 1), false, `${coin}:${network} below`);
            assert.strictEqual(isActive(network, coin, height), true, `${coin}:${network} at`);
        }
    }
}

describe('consensus parameters are frozen (track 8 guard)', function () {
    it('RETURN_OVERSIZE_ACTIVATION is frozen, armed at the v1.0.13 heights, and active on regtest', function () {
        assertCoinMapV1013Armed(vm.RETURN_OVERSIZE_ACTIVATION, vm.isReturnOversizeActive);
    });

    it('MATH_EXACT_ARITH_ACTIVATION is frozen, armed at the v1.0.13 heights, and active on regtest', function () {
        assertCoinMapV1013Armed(vm.MATH_EXACT_ARITH_ACTIVATION, vm.isMathExactArithActive);
    });

    it('METERED_SIZE_LIMIT_ACTIVATION is frozen, armed at the v1.0.13 heights, and active on regtest', function () {
        assertCoinMapV1013Armed(vm.METERED_SIZE_LIMIT_ACTIVATION, vm.isMeteredSizeLimitActive);
    });

    it('GAS_CEILING_EXHAUSTED_ACTIVATION is frozen, armed on mainnet from genesis and on testnet at the v0.24.0 cut', function () {
        assertCoinMapTestnetArmed(vm.GAS_CEILING_EXHAUSTED_ACTIVATION, vm.isGasCeilingExhaustedActive);
    });

    it('RESOURCE_FAULT_SIGNAL_ACTIVATION is frozen, armed on mainnet from genesis and on testnet at the v0.24.0 cut', function () {
        assertCoinMapTestnetArmed(vm.RESOURCE_FAULT_SIGNAL_ACTIVATION, vm.isResourceFaultSignalActive);
    });

    it('HOST_ERROR_STACK_STRIP_ACTIVATION is frozen, armed on mainnet from genesis and on testnet at the v0.24.0 cut', function () {
        assertCoinMapTestnetArmed(vm.HOST_ERROR_STACK_STRIP_ACTIVATION, vm.isHostErrorStackStripActive);
    });

    it('HOST_FAULT_HALT_ACTIVATION is frozen, armed on mainnet from genesis and on testnet at the v0.25.0 cut', function () {
        assertCoinMapTestnetArmed(vm.HOST_FAULT_HALT_ACTIVATION, vm.isHostFaultHaltActive, V0250_TESTNET);
    });

    it('JSON_STRINGIFY_REENTRY_ACTIVATION is frozen, armed on mainnet from genesis and on testnet at the v0.24.0 cut', function () {
        assertCoinMapTestnetArmed(vm.JSON_STRINGIFY_REENTRY_ACTIVATION, vm.isJsonStringifyReentryActive);
    });

    it('LINT_SYNTAX_DEPTH_ACTIVATION is frozen, armed on mainnet from genesis and on testnet at the v0.24.0 cut', function () {
        assertCoinMapTestnetArmed(vm.LINT_SYNTAX_DEPTH_ACTIVATION, vm.isLintSyntaxDepthActive);
    });

    it('HOST_CALL_BOUNDS_ACTIVATION is sealed, armed on mainnet from genesis and on testnet at the v0.24.0 cut', function () {
        assertTimeMapTestnetArmed(vm.HOST_CALL_BOUNDS_ACTIVATION, vm.isHostCallBoundsActive);
    });

    it('PER_ELEMENT_METER_ACTIVATION is sealed, armed on mainnet from genesis and on testnet at the v0.24.0 cut', function () {
        assertTimeMapTestnetArmed(vm.PER_ELEMENT_METER_ACTIVATION, vm.isPerElementMeterActive);
    });
});
