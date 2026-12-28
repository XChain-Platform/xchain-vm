'use strict';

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
 * Cross-repo pin for the simulator's transaction payment activation.
 ********************************************************************/

const assert = require('assert');
const path = require('path');

const { siblingCheckout, skipOrFail } = require('../../helpers/sibling_checkout.js');
const { TRANSACTION_PAYMENT_HEIGHTS } = require('../../../src/toolkit/simulator/constants.js');
const { isTransactionPaymentActive } = require('../../../src/toolkit/simulator/transaction_payment.js');

const PLATFORM_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const PAYMENT_KEY = 'transaction_payment_activation.TRANSACTION_PAYMENT_ACTIVATION';

function siblingOrSkip(ctx, rel) {
    const verdict = siblingCheckout(__dirname, path.join(PLATFORM_ROOT, rel));
    return skipOrFail(ctx, verdict, 'transaction-payment parity (' + rel + ')') ? verdict.path : null;
}

function loadFresh(absPath) {
    const resolved = require.resolve(absPath);
    delete require.cache[resolved];
    return require(resolved);
}

describe('simulator transaction payment activation agrees with the indexer', function () {
    it('mirrors every registry slot exactly', function () {
        const file = siblingOrSkip(this,
            path.join('xchain-indexer', 'src', 'consensus', 'gate_registry.js'));
        if (!file) return;
        assert.deepStrictEqual(TRANSACTION_PAYMENT_HEIGHTS, loadFresh(file).get(PAYMENT_KEY));
    });

    it('matches the registry predicate at every coin and boundary', function () {
        const file = siblingOrSkip(this,
            path.join('xchain-indexer', 'src', 'consensus', 'gate_registry.js'));
        if (!file) return;
        const registry = loadFresh(file);
        let checked = 0;
        for (const coin of ['BTC', 'LTC', 'DOGE', 'XCP']) {
            for (const network of ['mainnet', 'testnet', 'regtest']) {
                const threshold = TRANSACTION_PAYMENT_HEIGHTS[coin + ':' + network] ??
                    TRANSACTION_PAYMENT_HEIGHTS[network];
                const heights = [0, 1, 99999999, threshold - 1, threshold];
                for (const height of [...new Set(heights)]) {
                    assert.strictEqual(isTransactionPaymentActive(network, coin, height),
                        registry.activeAt(PAYMENT_KEY, network, coin, height, null),
                        coin + ':' + network + '@' + height + ': activation mismatch');
                    checked++;
                }
            }
        }
        assert.ok(checked >= 42, 'boundary sweep checked only ' + checked + ' cases');
    });
});
