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
 * XChain VM: harness selection
 *
 * Every activation that changes in-isolate harness text is a rule here, in a
 * fixed order. An execution computes one bit per rule from its own gates; with
 * no bit set it compiles HARNESS_SOURCE itself, byte for byte. Any other set of
 * bits compiles the harness derived for exactly those rules (derivation.js),
 * built once per set and kept with its own V8 cached data.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { HARNESS_SOURCE } = require('../runtime/harness_source.js');
const { deriveHarness, locateRules } = require('./derivation.js');
const resourceFaultSignal = require('./resource_fault_signal.js');
const hostErrorStackStrip = require('./host_error_stack_strip.js');
const hostCallBounds = require('./host_call_bounds.js');
const stringifyReentry = require('./json_stringify_reentry.js');
const perElementMeter = require('./per_element_meter.js');
const stringReceiverMeter = require('./string_receiver_meter.js');
const toStringSizeMeter = require('./tostring_size_meter.js');
const observableNativeInputMeter = require('./observable_native_input_meter.js');
const parseArgumentMeter = require('./parse_argument_meter.js');
const toNumberSizeMeter = require('./tonumber_size_meter.js');
const transactionPayment = require('./transaction_payment.js');
const payableAddress = require('./payable_address.js');
const allocationMeter = require('./allocation_meter.js');
const { strictPass, proveStrictPass } = require('./allocation_surface/strict_pass.js');
const nativeStackTerminal = require('../native_stack/harness_rule.js');
const { nativeDepthPass } = require('./native_depth/harness_pass.js');
const { isHostErrorStackStripActive } = require('../host_error_stack_strip_heights.js');
const { isHostCallBoundsActive } = require('../host_call_bounds.js');
const { isJsonStringifyReentryActive } = require('../json_stringify_reentry_heights.js');
const { isPerElementMeterActive } = require('../per_element_meter.js');
const { isStringReceiverMeterActive } = require('../string_receiver_meter.js');
const { isToStringSizeMeterActive } = require('../tostring_size_meter.js');
const { isObservableNativeInputMeterActive } = require('../height_gates/observable_native_input_meter.js');
const { isParseArgumentMeterActive } = require('../height_gates/parse_argument_meter.js');
const { isToNumberSizeMeterActive } = require('../height_gates/tonumber_size_meter.js');
const { isVmPayableAddressActive } = require('../height_gates/payable_address.js');
const { isAllocationMeterActive } = require('../height_gates/allocation_meter.js');
const { isNativeDepthActive } = require('../height_gates/native_depth.js');

// The rules in their fixed order; a rule's bit is 1 << its index. The native stack
// rule is last so it can be dropped without moving any other bit.
const RULES = [resourceFaultSignal, hostErrorStackStrip, hostCallBounds, stringifyReentry, perElementMeter,
    stringReceiverMeter, toStringSizeMeter, observableNativeInputMeter, parseArgumentMeter,
    toNumberSizeMeter, transactionPayment, payableAddress, allocationMeter, nativeStackTerminal];
const bitOf = (rule) => 1 << RULES.indexOf(rule);

// The native depth rule rewrites the finished text of any combination instead of editing
// lines, so it is a bit above the rules, not one of them. It builds on four of them,
// which every combination that carries it carries too.
const NATIVE_DEPTH = 1 << RULES.length;
const NATIVE_DEPTH_RULES = NATIVE_DEPTH | bitOf(hostCallBounds) | bitOf(stringifyReentry) |
    bitOf(allocationMeter) | bitOf(nativeStackTerminal);

// Replace one exact span of a rule's helper text, refusing a text it no longer matches.
function rewriteOnce(label, text, from, to) {
    const hits = text.split(from).length - 1;
    if (hits !== 1) throw new Error('xchain-vm: ' + label + ' helper rewrite matched ' + hits + ' times: ' + from.trim());
    return text.replace(from, () => to);
}

// Rules whose helper text depends on another armed rule. The host-call bounds rule
// lends one depth level to a host call's argument array in wrap() and hands it to the
// JSON.stringify wrapper; armed beside it:
//   - the host error stack strip's __wrapArmed serializes the arguments for wrap(),
//     so it lends the same level;
//   - the re-entrant JSON.stringify wrapper replaces the legacy wrapper the host-call
//     bounds edits reach, so it takes and clears the allowance itself, and a nested
//     call from a toJSON, replacer or getter gets none.
const COUPLINGS = [
    {
        rule: hostErrorStackStrip, with: hostCallBounds,
        apply: (text) => rewriteOnce(hostErrorStackStrip.LABEL, text, hostErrorStackStrip.ARGUMENT_LINE,
            hostCallBounds.EDITS[0][1] + '\n'),
    },
    {
        rule: stringifyReentry, with: hostCallBounds,
        apply: (text) => rewriteOnce(stringifyReentry.LABEL, rewriteOnce(stringifyReentry.LABEL, text,
            '    function __rsfStringifyReentrant(value) {\n',
            '    function __rsfStringifyReentrant(value) {\n' +
            '        var allowance = __hostArgDepthAllowance; __hostArgDepthAllowance = 0;\n'),
            '            copy = __resolveForStringify(value, arguments[1]);\n',
            '            copy = __resolveForStringify(value, arguments[1], allowance);\n'),
    },
    {
        rule: observableNativeInputMeter, with: toNumberSizeMeter,
        apply: (text) => rewriteOnce(observableNativeInputMeter.LABEL, text,
            '        var n = +value;\n', '        var n = +__tnInput(value);\n'),
    },
    {
        rule: perElementMeter, with: allocationMeter,
        apply: (text) => allocationMeter.PER_ELEMENT_EDITS.reduce((t, [a, b]) => rewriteOnce(perElementMeter.LABEL, t, a, b), text),
    },
    {
        rule: hostErrorStackStrip, with: allocationMeter,
        apply: (text) => allocationMeter.HOST_RESULT.reduce((t, [a, b]) => rewriteOnce(hostErrorStackStrip.LABEL, t, a, b), text),
    },
    {
        rule: toNumberSizeMeter, with: allocationMeter,
        apply: (text) => allocationMeter.TONUMBER_HELPERS.reduce((t, [a, b]) => rewriteOnce(toNumberSizeMeter.LABEL, t, a, b), text),
    },
    {
        rule: perElementMeter, with: toNumberSizeMeter,
        apply: (text) => rewriteOnce(perElementMeter.LABEL, rewriteOnce(perElementMeter.LABEL, text,
            '            var size = +rawSize;\n', '            var size = +__tnInput(rawSize);\n'),
            '        var count = +literals.length;\n', '        var count = +__tnInput(literals.length);\n'),
    },
];

// List the rules whose edit text depends on another armed rule. The parse argument
// meter edits no line of its own; armed beside a meter that wraps parseInt and
// parseFloat, it replaces that meter's flat parse charge with the priced one,
// repriced once here so every combination shares one edit list.
// Armed beside the ToNumber size meter, the native stack hooks charge the string an
// apply array-like length or a spread segment list length converts from, as every
// other harness length read does.
const NATIVE_STACK_TONUMBER = [
    ['function __nstLen(v) { var n = +v;', 'function __nstLen(v) { var n = +__tnInput(v);'],
    ['for (var i = 0; i < segments.length; i++) {', 'for (var i = 0; i < __tnInput(segments.length); i++) {'],
];
// Build a coupled edit list once per list it starts from. The derivation locates each
// list once, so combinations that share a list must hand it the same array.
function oncePerList(build) {
    const built = new WeakMap();
    return (edits) => {
        if (!built.has(edits)) built.set(edits, build(edits));
        return built.get(edits);
    };
}

const EDIT_COUPLINGS = [stringReceiverMeter, observableNativeInputMeter].map((rule) => ({
    rule, with: parseArgumentMeter,
    edits: parseArgumentMeter.repriceParseEdits(rule.LABEL, rule.EDITS),
})).concat([{
    rule: nativeStackTerminal, with: toNumberSizeMeter,
    edits: nativeStackTerminal.EDITS.map(([from, to], i) => [from, i !== 0 ? to
        : NATIVE_STACK_TONUMBER.reduce((text, [a, b]) => rewriteOnce(nativeStackTerminal.LABEL, text, a, b), to)]),
}, {
    // The re-entrant JSON.stringify wrapper captures its own native, which takes the
    // allocation meter's output charge as the legacy wrapper's does.
    rule: stringifyReentry, with: allocationMeter,
    map: oncePerList((edits) => edits.map(([from, to], i) => [from, i !== 0 ? to
        : rewriteOnce(stringifyReentry.LABEL, to, ...allocationMeter.REENTRY_STRINGIFY)])),
}, {
    // The observable native-input meter rewrites the String concat block, so armed
    // beside it the allocation meter's concat call goes into that rewritten text.
    rule: allocationMeter, with: observableNativeInputMeter,
    map: oncePerList((edits) => edits.filter((edit) => edit !== allocationMeter.STRING_CONCAT_EDIT)),
}, {
    // Applied after the parse-argument entry above, to whichever edit list it left.
    rule: observableNativeInputMeter, with: allocationMeter,
    map: oncePerList((edits) => edits.map(([from, to]) => [from, !to.includes(allocationMeter.ONIM_STRING_CONCAT[0]) ? to
        : rewriteOnce(observableNativeInputMeter.LABEL, to, ...allocationMeter.ONIM_STRING_CONCAT)])),
}, {
    // Applied after the entries above, to whichever edit list they left.
    rule: nativeStackTerminal, with: allocationMeter,
    map: oncePerList((edits) => edits.map(([from, to], i) => [from, i !== 0 ? to
        : [allocationMeter.NATIVE_STACK_GAS, ...allocationMeter.NATIVE_STACK_TEXT].reduce(
            (text, [a, b]) => rewriteOnce(nativeStackTerminal.LABEL, text, a, b), to)])),
}, {
    // The ToNumber rule rewrites __lockMethod too, so armed beside it the allocation
    // meter's recorded lock goes into that rewritten text.
    rule: allocationMeter, with: toNumberSizeMeter,
    map: oncePerList((edits) => edits.filter((edit) => edit !== allocationMeter.LOCK_EDIT && edit !== allocationMeter.SPREAD_METER_EDIT)),
}, {
    rule: toNumberSizeMeter, with: allocationMeter,
    map: oncePerList((edits) => edits.map(([from, to]) => [from, [allocationMeter.LOCK_EDIT, allocationMeter.TONUMBER_SPREAD_METER]
        .reduce((text, pair) => !text.includes(pair[0]) ? text : rewriteOnce(toNumberSizeMeter.LABEL, text, ...pair), to)])),
}]);

// Rewritten helper text, kept per coupling and the text it starts from, so combinations
// that share a coupling rewrite its text once.
const COUPLED_HELPERS = new Map(COUPLINGS.map((c) => [c, new Map()]));
function coupledHelpers(coupling, text) {
    const built = COUPLED_HELPERS.get(coupling);
    if (!built.has(text)) built.set(text, coupling.apply(text));
    return built.get(text);
}

function rulesFor(mask) {
    const armed = RULES.filter((rule) => (mask & bitOf(rule)) !== 0);
    const selected = armed.includes(observableNativeInputMeter)
        ? armed.filter((rule) => rule !== stringReceiverMeter) : armed;
    return selected.map((rule) => {
        let helpers = rule.HELPERS;
        for (const c of COUPLINGS)
            if (c.rule === rule && armed.includes(c.with)) helpers = coupledHelpers(c, helpers);
        let edits = rule.EDITS;
        for (const c of EDIT_COUPLINGS)
            if (c.rule === rule && armed.includes(c.with)) edits = c.map ? c.map(edits) : c.edits;
        return { label: rule.LABEL, edits, helpers };
    });
}

const SOURCES = new Map([[0, HARNESS_SOURCE]]);

// Derive the harness for one combination afresh, without keeping it. The strict pass a
// combination with the allocation meter takes moves no line and no text a later rule edits.
const deriveRules = (mask) => deriveHarness(HARNESS_SOURCE, rulesFor(mask));
function deriveHarnessFor(mask) {
    const source = deriveRules(mask);
    return finishHarness(mask, (mask & bitOf(allocationMeter)) !== 0 ? strictPass(source) : source);
}

// The native depth rule's step, last over the text an execution compiles. A combination
// without the rule is returned as it came.
function finishHarness(mask, source) {
    return (mask & NATIVE_DEPTH) !== 0 ? nativeDepthPass(source) : source;
}
const withoutNativeDepth = (mask) => mask & ~NATIVE_DEPTH;

function harnessSourceFor(mask) {
    let source = SOURCES.get(mask);
    if (source === undefined) {
        source = deriveHarnessFor(mask);
        SOURCES.set(mask, source);
    }
    return source;
}

// Load-time proof over every combination: each one derives (no two rules edit the
// same harness line, every edit and coupling still matches), and the empty one is
// the unarmed harness itself. The text is built only for a combination an execution
// asks for, because building all of them slows every worker's start.
for (let mask = 1; mask < 1 << RULES.length; mask++) locateRules(HARNESS_SOURCE, rulesFor(mask));
proveStrictPass(deriveRules((1 << RULES.length) - 1));
// The native depth pass throws on a text it no longer matches: prove it on the smallest
// combination and on every rule.
for (const mask of [NATIVE_DEPTH_RULES, 2 * NATIVE_DEPTH - 1]) deriveHarnessFor(mask);
if (deriveHarness(HARNESS_SOURCE, []) !== HARNESS_SOURCE) throw new Error('xchain-vm: the unarmed harness is not HARNESS_SOURCE');

// One bit per rule, from the gates the execution resolved.
function harnessMask(gates) {
    return (gates.resourceFaultSignal ? bitOf(resourceFaultSignal) : 0) |
        (gates.hostErrorStackStrip ? bitOf(hostErrorStackStrip) : 0) |
        (gates.hostCallBounds ? bitOf(hostCallBounds) : 0) |
        (gates.stringifyReentry ? bitOf(stringifyReentry) : 0) |
        (gates.perElementMeter ? bitOf(perElementMeter) : 0) |
        (gates.stringReceiverMeter ? bitOf(stringReceiverMeter) : 0) |
        (gates.toStringSizeMeter ? bitOf(toStringSizeMeter) : 0) |
        (gates.observableNativeInputMeter ? bitOf(observableNativeInputMeter) : 0) |
        (gates.parseArgumentMeter ? bitOf(parseArgumentMeter) : 0) |
        (gates.toNumberSizeMeter ? bitOf(toNumberSizeMeter) : 0) |
        (gates.transactionPayment ? bitOf(transactionPayment) : 0) |
        (gates.payableAddress ? bitOf(payableAddress) : 0) |
        (gates.allocationMeter ? bitOf(allocationMeter) : 0) |
        (gates.nativeStackTerminal ? bitOf(nativeStackTerminal) : 0) |
        (gates.nativeDepth ? NATIVE_DEPTH_RULES : 0);
}

// The mask for one execution: the per-coin height gates at its coin and height, the
// block-time gates at its block time, and the three gates the caller already resolved
// for other uses (the resource fault signal for the classifier, and the native stack
// and ToNumber rules for the metering transform), so no execution can disagree with itself.
function executionHarnessMask(opts, coin, height, resourceFaultSignalOn, nativeStackTerminalOn, toNumberSizeMeterOn) {
    const blockTime = opts.blockContext && Number(opts.blockContext.timestamp);
    return harnessMask({
        resourceFaultSignal: resourceFaultSignalOn === true,
        hostErrorStackStrip: isHostErrorStackStripActive(opts.network, coin, height),
        hostCallBounds: isHostCallBoundsActive(opts.network, blockTime),
        stringifyReentry: isJsonStringifyReentryActive(opts.network, coin, height),
        perElementMeter: isPerElementMeterActive(opts.network, blockTime),
        stringReceiverMeter: isStringReceiverMeterActive(opts.network, blockTime),
        toStringSizeMeter: isToStringSizeMeterActive(opts.network, blockTime),
        observableNativeInputMeter: isObservableNativeInputMeterActive(opts.network, blockTime),
        parseArgumentMeter: isParseArgumentMeterActive(opts.network, blockTime),
        toNumberSizeMeter: toNumberSizeMeterOn === undefined
            ? isToNumberSizeMeterActive(opts.network, blockTime) : toNumberSizeMeterOn === true,
        transactionPayment: Object.hasOwn(opts, 'transactionPayment'),
        payableAddress: isVmPayableAddressActive(opts.network, coin, height),
        allocationMeter: isAllocationMeterActive(opts.network, coin, height),
        nativeStackTerminal: nativeStackTerminalOn === true,
        nativeDepth: isNativeDepthActive(opts.network, coin, height),
    });
}

// Compile the harness for this mask. Mask 0 keeps the instance's own unarmed source
// and cached data (vm._harnessSource, vm._harnessCachedData); every other mask keeps
// its cached data in vm._armedHarnessCache.
function compileHarness(vm, isolate, mask) {
    if (mask === 0) {
        const script = vm.isolateManager.compileScript(isolate, vm._harnessSource, vm._harnessCachedData);
        if (!vm._harnessCachedData) {
            try { vm._harnessCachedData = vm.isolateManager.getCachedData(script); } catch (e) { /* non-fatal */ }
        }
        return script;
    }
    if (!vm._armedHarnessCache) vm._armedHarnessCache = new Map();
    const cached = vm._armedHarnessCache.get(mask) || null;
    const script = vm.isolateManager.compileScript(isolate, harnessSourceFor(mask), cached);
    if (!cached) {
        try { vm._armedHarnessCache.set(mask, vm.isolateManager.getCachedData(script)); } catch (e) { /* non-fatal */ }
    }
    return script;
}

module.exports = {
    RULES, COUPLINGS, EDIT_COUPLINGS, NATIVE_DEPTH_RULES, finishHarness, withoutNativeDepth, rulesFor, deriveRules,
    deriveHarnessFor, harnessSourceFor, harnessMask, executionHarnessMask, compileHarness,
};
