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

// Price parseInt and parseFloat by the argument they parse instead of a flat
// per-call charge. Mainnet and testnet require a coordinated flag day; regtest
// keeps the armed behavior continuously tested.
const PARSE_ARGUMENT_METER_ACTIVATION = Object.seal({
    mainnet: null,
    testnet: null,
    regtest: 0,
});

function isParseArgumentMeterActive(network, blockTime) {
    const gate = PARSE_ARGUMENT_METER_ACTIVATION[network];
    return Number.isFinite(gate) &&
        (gate === 0 || (Number.isFinite(blockTime) && blockTime >= gate));
}

module.exports = {
    PARSE_ARGUMENT_METER_ACTIVATION,
    isParseArgumentMeterActive,
};
