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
 * XChain VM: isolate-free tokenizer completeness check
 ********************************************************************/
// @ts-nocheck

const { boundedTokenizer } = require('../lint-core/regex_group_depth.js');
const { isHostStackOverflow, CONTRACT_ECMA_VERSION } = require('../lint-core.js');

// Return the tokenizer error that stopped the depth scans early and left the rest unbounded.
// A tokenizer overflow is not such a stop: it stays a host fault, so it returns null.
function depthScanStop(code, enforceRegexGroupDepth) {
    try {
        // Create the same bounded tokenizer used by the depth checks.
        const tokenizer = boundedTokenizer(code, enforceRegexGroupDepth);
        // Consume every token so an incomplete scan exposes its stopping error.
        for (;;) {
            if (tokenizer.getToken().type.label === 'eof') return null;
        }
    } catch (e) {
        return isHostStackOverflow(e) ? null : e;
    }
}

// Refuse a source the depth scans could not tokenize to its end.
// Quote only a tokenizer SyntaxError in the acorn parse refusal's words.
function tokenizerStopFinding(code, enforceRegexGroupDepth) {
    const stop = depthScanStop(code, enforceRegexGroupDepth);
    if (!(stop instanceof SyntaxError)) return null;
    return { valid: false, error: 'unsupported syntax (ES' + CONTRACT_ECMA_VERSION + ' maximum): ' + stop.message };
}

// Adapt the consensus validator's refusal to the toolkit gate finding shape.
function tokenizerCompleteFinding(code, enforceRegexGroupDepth) {
    const stopped = tokenizerStopFinding(code, enforceRegexGroupDepth);
    if (!stopped) return null;
    return { rule: 'unsupported-syntax', message: stopped.error, line: null, severity: 'error' };
}

module.exports = { depthScanStop, tokenizerStopFinding, tokenizerCompleteFinding };
