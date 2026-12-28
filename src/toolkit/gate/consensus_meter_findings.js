/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * This file is part of XChain Platform. Licensed under the GNU Affero
 * General Public License v3.0 or later; see LICENSE.md.
 *
 **********************************************************************
 * Static findings from the execution meter's own refusal checks.
 ********************************************************************/
// @ts-nocheck

const { meterCode } = require('../../metering.js');
const {
    AllocationSyntaxError,
    ALLOCATION_SYNTAX_REFUSAL
} = require('../../metering/allocation_syntax.js');
const {
    MeteredSizeError,
    maxMeteredChars,
    assertMeteredSize
} = require('../../metering/size_limit.js');
const { resolveLimits } = require('../../index/runtime/limits_defaults.js');

const HEAP_LIMIT_MB = resolveLimits().maxMemory;

function finding(rule, message) {
    return { rule, message, line: null, severity: 'error' };
}

function meterOptions(allocationMeter) {
    return {
        specEvalOrder: true,
        meterCallSpread: true,
        meterRestPattern: true,
        meterToNumber: true,
        nativeStackTerminal: true,
        meterAllocations: allocationMeter,
        nativeDepth: allocationMeter,
        maxChars: maxMeteredChars(HEAP_LIMIT_MB, allocationMeter)
    };
}

function runMeter(code, allocationMeter) {
    const opts = meterOptions(allocationMeter);
    const metered = meterCode(code, opts);
    assertMeteredSize(metered.length, opts.maxChars);
}

function consensusMeterFindings(code) {
    if (typeof code !== 'string') return [];
    const out = [];
    for (const allocationMeter of [false, true]) {
        try {
            runMeter(code, allocationMeter);
        } catch (e) {
            if (e instanceof AllocationSyntaxError)
                out.push(finding('allocation-syntax', ALLOCATION_SYNTAX_REFUSAL));
            if (e instanceof MeteredSizeError && !out.some((item) => item.rule === 'metered-size'))
                out.push(finding('metered-size', e.message));
        }
    }
    return out;
}

module.exports = { consensusMeterFindings };
