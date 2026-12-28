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
 * Native depth and captured harness primitives activation
 *
 * At and above this activation the harness reaches no function or global a
 * contract can replace, and every native that recurses shares one fixed depth
 * budget (../armed_harness/native_depth/limits.js), so the same contract ends
 * the same way whatever stack the host gives the engine. Below it nothing
 * moves. Null leaves a chain unarmed; regtest runs the rule from genesis.
 *
 * This rule and the allocation meter start at one height. The budget needs that
 * meter's wrapper around every builtin to see builtins that call each other, and
 * the meter's heap limit needs this rule's worker, whose loss is a host fault and
 * never a contract result. Both need the metered size limit: a text the engine cannot
 * compile would end by whatever the host does with it. That limit stands on its own, so
 * it may start earlier than the other two on purpose, and never later. Any other set of
 * heights is refused when the VM loads.
 ********************************************************************/
'use strict';

const { resolveRegtestGenesisHeightGate } = require('./regtest_genesis.js');
const { ALLOCATION_METER_ACTIVATION } = require('./allocation_meter.js');
const { METERED_SIZE_LIMIT_ACTIVATION } = require('./metered_size_limit.js');

const NATIVE_DEPTH_ACTIVATION = Object.freeze({
    'BTC:mainnet': 982272,
    'LTC:mainnet': 3238988,
    'DOGE:mainnet': 6520420,
    'BTC:testnet': 169121,
    'LTC:testnet': 5206175,
    'DOGE:testnet': 68219171,
});

/**
 * Throw unless every chain has all three rules or none: the meter and the depth rule at one
 * height, and the size limit at that height or earlier.
 */
function assertStartHeights(meterMap, depthMap, sizeMap) {
    for (const chain of new Set([meterMap, depthMap, sizeMap].flatMap(Object.keys))) {
        const [meter, depth, size] = [meterMap, depthMap, sizeMap].map((map) => map[chain] ?? null);
        const sized = meter === null ? size === null : size !== null && size <= meter;
        if (meter !== depth || !sized) throw new Error('xchain-vm: the allocation meter and the native depth rule start at one ' +
            'height and the metered size limit at that height or earlier, but ' + chain + ' has heights ' + meter + ' and ' + depth + ' and ' + size);
    }
}
assertStartHeights(ALLOCATION_METER_ACTIVATION, NATIVE_DEPTH_ACTIVATION, METERED_SIZE_LIMIT_ACTIVATION);

function isNativeDepthActive(network, coin, blockHeight) {
    return resolveRegtestGenesisHeightGate(NATIVE_DEPTH_ACTIVATION, network, coin, blockHeight);
}

module.exports = { NATIVE_DEPTH_ACTIVATION, assertStartHeights, isNativeDepthActive };
