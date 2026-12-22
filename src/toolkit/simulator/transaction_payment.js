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
 * Toolkit simulator: transaction payment context parity
 ********************************************************************/
// @ts-nocheck

const { TRANSACTION_PAYMENT_HEIGHTS } = require('./constants.js');
const warnedSimulators = new WeakSet();

function isTransactionPaymentActive(network, coin, blockHeight) {
    if (typeof network !== 'string') return false;
    const coinSlot = coin == null ? null : String(coin) + ':' + network;
    const threshold = coinSlot && Object.hasOwn(TRANSACTION_PAYMENT_HEIGHTS, coinSlot)
        ? TRANSACTION_PAYMENT_HEIGHTS[coinSlot]
        : TRANSACTION_PAYMENT_HEIGHTS[network];
    const height = parseInt(blockHeight);
    return typeof threshold === 'number' && Number.isFinite(threshold) &&
        Number.isFinite(height) && height >= threshold;
}

function snapshotTransactionPayment(value) {
    const snapshot = {};
    if (value === undefined || value === null) return snapshot;
    if (typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError('transactionPayment must be an object mapping tick to amount');
    }
    for (const tick of Object.keys(value)) {
        Object.defineProperty(snapshot, tick, {
            value: String(value[tick]), enumerable: true, writable: true, configurable: true
        });
    }
    return snapshot;
}

function transactionPaymentOptions(simulator, opts) {
    if (isTransactionPaymentActive(simulator.network, simulator.coin, simulator.block.height)) {
        return { transactionPayment: snapshotTransactionPayment(opts.transactionPayment) };
    }
    if (Object.hasOwn(opts, 'transactionPayment') && !warnedSimulators.has(simulator)) {
        warnedSimulators.add(simulator);
        console.warn(
            '[xchain-vm simulator] transactionPayment was omitted because the chain does not ' +
            'expose it at this network and block height.'
        );
    }
    return {};
}

module.exports = { isTransactionPaymentActive, snapshotTransactionPayment, transactionPaymentOptions };
