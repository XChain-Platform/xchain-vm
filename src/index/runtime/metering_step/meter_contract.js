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
 * XChain VM: the metering step of the execution pipeline
 *
 * Resolves the metering gates, meters the contract source and settles a source
 * the meter refuses. Called by XChainVM.execute (../execute.js).
 ********************************************************************/
// @ts-nocheck

const { ALLOCATION_SYNTAX_REFUSAL_GAS } = require('../../../metering/allocation_costs.js');
const { AllocationSyntaxError } = require('../../../metering/allocation_syntax.js');
const { MeteredSizeError, maxMeteredChars } = require('../../../metering/size_limit.js');
const { isMeteredSizeLimitActive } = require('../../height_gates/metered_size_limit.js');
const { HostFaultError } = require('../../../errors.js');
const { isMeteringEvalOrderActive, isCallSpreadMeterActive, isRestPatternMeterActive } = require('../activations.js');
const { isHostStackOverflow } = require('../../../lint-core.js');

// Stored code outside the allocation meter's syntax table ends with one fixed error
// and one fixed charge, clamped to the ceiling like any other charge.
function refuseAllocationSyntax(vm, gasTracker, emissionCollector, e) {
    const message = 'error: banned syntax: ' + e.message;
    try { gasTracker.charge(ALLOCATION_SYNTAX_REFUSAL_GAS); } catch (charge) {
        return vm.errorResult(gasTracker, emissionCollector, message, gasTracker.ceiling);
    }
    return vm.errorResult(gasTracker, emissionCollector, message);
}

// Returns { meteredCode }, or { refusal } holding the result that ends the run.
function meterContract(vm, opts, step) {
    const { gasTracker, emissionCollector, moBlockTime } = step;
    // Meter the contract code. L-3 gate: resolve spec-correct `obj[k] += rhs`
    // evaluation order from this execution's block time (isMeteringEvalOrderActive),
    // the same network-aware route the H-5 state-key gate uses. A missing/garbage
    // timestamp resolves to NaN, so an un-timestamped caller stays pre-gate on
    // mainnet (legacy __setconcat order). Below the gate the transform output is
    // byte-identical to the historical form.
    const specEvalOrder = isMeteringEvalOrderActive(opts.network, moBlockTime);
    // Same block-time route resolves the call/new argument-spread metering gate
    // (isCallSpreadMeterActive); below it the spread is emitted verbatim (legacy).
    const meterCallSpread = isCallSpreadMeterActive(opts.network, moBlockTime) || step.iterSetMeterOn;
    // ...and the destructuring-rest metering gate (isRestPatternMeterActive).
    // Below it a rest destructure is emitted verbatim (legacy flat __gas(1)), so
    // a pre-gate block replays byte-identically; at/after it the rest SOURCE is
    // routed through __arrspread/__objspreadmeter and the O(n) copy is billed.
    const meterRestPattern = isRestPatternMeterActive(opts.network, moBlockTime);
    // Bound the text this run would compile, so a source some host cannot compile ends the
    // same way on every host. The bound follows the heap limit the run gets.
    const maxChars = isMeteredSizeLimitActive(opts.network, step.coin, step.height)
        ? maxMeteredChars(vm.limits.maxMemory, step.allocationMeterOn) : undefined;
    try {
        return { meteredCode: vm.getMeteredCode(
            step.code, specEvalOrder, meterCallSpread, meterRestPattern, step.codeHash,
            step.nativeStackTerminal, step.meterToNumberOn, step.allocationMeterOn, step.nativeDepthOn, maxChars, step.engineRuleOn) };
    } catch (e) {
        if (step.overflowIsHostFault && isHostStackOverflow(e))
            throw new HostFaultError('metering stack overflow: ' + e.message);
        if (e instanceof AllocationSyntaxError)
            return { refusal: refuseAllocationSyntax(vm, gasTracker, emissionCollector, e) };
        if (e instanceof MeteredSizeError)
            return { refusal: vm.errorResult(gasTracker, emissionCollector, 'error: ' + e.message) };
        return { refusal: vm.errorResult(gasTracker, emissionCollector, 'error: metering failed: ' + e.message) };
    }
}

module.exports = { meterContract };
