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
 * XChain VM: tokenizer-complete lint activation
 *
 * Refuse sources the bounded depth-scan tokenizer cannot read to EOF.
 * Export the activation through public_exports.js.
 ********************************************************************/
// @ts-nocheck

// Activate refusal when a source stops the depth scans at a tokenizer error.
// Run the rule from genesis on mainnet and regtest; testnet arms at block time
// 1796961600 (2026-12-11T04:00Z), the 1.0.2 testnet no-arm line.
const LINT_TOKENIZER_COMPLETE_ACTIVATION = Object.seal({
    mainnet: 0,
    testnet: 1796961600,
    regtest: 0,
});

function isLintTokenizerCompleteActive(network, blockTime) {
    const gate = LINT_TOKENIZER_COMPLETE_ACTIVATION[network];
    if (!Number.isFinite(gate)) return false;
    return gate === 0 || (Number.isFinite(blockTime) && blockTime >= gate);
}

module.exports = {
    LINT_TOKENIZER_COMPLETE_ACTIVATION,
    isLintTokenizerCompleteActive,
};
