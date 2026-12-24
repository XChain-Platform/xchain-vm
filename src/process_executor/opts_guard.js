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

// Read-only data opts and the method each one's legacy closure accessor exposes
// (the probes readonly-accessors.js uses to tell an accessor from a snapshot).
const ACCESSOR_PROBES = {
    oracleData: 'getPrice',
    crossChainData: 'getAttestation',
    attestationData: 'getResponse',
    contractStakeData: 'getStake',
    pollData: 'getPollResult'
};

/**
 * The in-process executor still accepts a closure accessor for these opts. The
 * worker channel is JSON, which drops function-valued properties without error,
 * so the worker would read an empty snapshot and return a normal-looking result
 * that differs from the in-process one. Name the first such field so the
 * dispatch can be refused instead.
 * @returns {?string} the offending opts key, or null when every field can cross
 */
function closureAccessorField(opts) {
    if (!opts || typeof opts !== 'object') return null;
    for (const [field, probe] of Object.entries(ACCESSOR_PROBES)) {
        const value = opts[field];
        if (value && typeof value[probe] === 'function') return field;
    }
    return null;
}

/**
 * Name the first opts field that is a function or holds one at any depth. The native
 * depth rule refuses these outright, where the older guard above names only the known
 * accessors. A field's own members may be inherited, as an accessor class's are.
 * @returns {?string} the offending opts key, or null when every field is plain data
 */
function functionField(opts) {
    for (const [field, value] of Object.entries(opts || {})) {
        if (typeof value === 'function' || holdsFunction(value, 0)) return field;
        if (value === null || typeof value !== 'object') continue;
        for (const key in value) if (typeof value[key] === 'function') return field;
    }
    return closureAccessorField(opts);
}

// Host data nests a few levels; the bound only ends a walk over a cyclic value, which
// the channel refuses itself.
const MAX_WALK_DEPTH = 32;
function holdsFunction(value, depth) {
    if (value === null || typeof value !== 'object' || depth > MAX_WALK_DEPTH) return false;
    for (const key of Object.keys(value)) {
        if (typeof value[key] === 'function' || holdsFunction(value[key], depth + 1)) return true;
    }
    return false;
}

module.exports = { closureAccessorField, functionField };
