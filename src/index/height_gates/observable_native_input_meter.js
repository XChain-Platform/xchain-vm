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

// Charge native work from stable inputs. Mainnet and testnet require a
// coordinated flag day; regtest keeps the armed behavior continuously tested.
const OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION = Object.seal({
    mainnet: null,
    testnet: null,
    regtest: 0,
});

function isObservableNativeInputMeterActive(network, blockTime) {
    const gate = OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION[network];
    return Number.isFinite(gate) &&
        (gate === 0 || (Number.isFinite(blockTime) && blockTime >= gate));
}

module.exports = {
    OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION,
    isObservableNativeInputMeterActive,
};
