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
 * XChain VM: allocation meter harness rule
 *
 * The harness compiled when the allocation meter activation is armed
 * (../height_gates/allocation_meter.js), one rule of select.js. The legacy
 * wrappers charge one gas per element, which lets a rooted loop of
 * pointer-sized results outgrow half the isolate heap before the gas ceiling.
 * Armed, every builtin that returns a fresh array, object or collection entry
 * also pays the static schedule (allocation_costs.js) for each slot it can
 * produce, sized from its inputs before the native runs:
 *   - Array(n) in every call form, through a wrapper on the Array binding;
 *   - copying array methods, split, Array.from, the Object enumerators,
 *     assign, fromEntries, groupBy, JSON.parse (by the shape its text can
 *     produce), Set algebra, and every Map, Set, WeakMap and WeakSet insert;
 *   - push, unshift, splice, fill and copyWithin in every call form, and
 *     builtin iterators drained by spreads, rests, Array.from and toArray
 *     (allocation_meter_sinks.js);
 *   - member writes whose key may be an index or length, in every operator and
 *     target position, computed literal keys, spread sources and fn.arguments
 *     reads, which the metering transform routes through __gas with an
 *     operation code (static_allocation_writes.js);
 *   - flat, flatMap, Array and TypedArray join, JSON.stringify and replaceAll,
 *     whose result is sized by what their inputs reference, charged for that
 *     result before the native builds it (allocation_meter_output.js).
 *
 * Every function a contract can reach has one entry in the price table
 * (allocation_surface/price_table.js); the ones not listed above are charged by
 * the one wrapper that table drives (allocation_surface/wrapper.js).
 * A source a contract can shape (its own iterator, an array-like, a list of index
 * keys that exists only once it is read) is charged item by item or key by key
 * before the native takes it (allocation_surface/paid_sources.js). The named keys
 * of an object are charged once they are listed; that one transient is bounded by
 * the object the contract already paid to build.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { deriveHarness } = require('./derivation.js');
const { COPY_HELPERS } = require('./allocation_surface/charged_copies.js');
const { strictPass } = require('./allocation_surface/strict_pass.js');
const { HELPERS: CORE_HELPERS, OBJECT_UNITS } = require('./allocation_meter_helpers.js');
const { SINK_HELPERS } = require('./allocation_meter_sinks.js');
const { OUTPUT_EDITS, OUTPUT_HELPERS, STRING_CONCAT_EDIT, ONIM_STRING_CONCAT } = require('./allocation_meter_output.js');

const { SYNTAX_EDITS, SYNTAX_HELPERS, LOCK_EDIT, HOST_RESULT, TONUMBER_HELPERS, NATIVE_STACK_TEXT } = require('./allocation_surface/syntax_hooks.js');
const { KEY_LIST_EDITS, SPREAD_METER_EDIT, TONUMBER_SPREAD_METER, SOURCE_HELPERS } = require('./allocation_surface/paid_sources.js');
const { WRAPPER_HELPERS } = require('./allocation_surface/wrapper.js');
const { PLAIN_HELPERS } = require('./allocation_surface/plain_makers.js');
const { ARRAY_HELPERS } = require('./allocation_surface/array_makers.js');
const { WORK_HELPERS, MATH_EDITS } = require('./allocation_surface/work_meter.js');
const { NUMBER_HELPERS } = require('./allocation_surface/number_arguments.js');
const { ALLOCATION_SLOT_GAS: SLOT, BUCKET_WORK } = require('../../metering/allocation_costs.js');

const EDITS = [
    // The buffer and view constructors are charged whatever the block time says, and with none.
    ["    if (typeof __blockTime === 'number' &&", "    if (true || typeof __blockTime === 'number' &&"],
    ['    var __gasFunc = function(n) {',
     "    var __gasFunc = function(n) { __amTicks++; if (typeof n === 'string') return __amOp(n, arguments[1], arguments[2]); if (arguments.length > 1) n += __amCaughtGas(arguments[1]);"],
    // The Array and TypedArray methods the legacy length meter wraps keep that wrapper
    // and its charge; the slot charge sits under it, on the native it captures
    // (allocation_meter_helpers.js). String split gets its own armed wrapper.
    ["     'toReversed', 'toSpliced', 'with'].forEach(function(m) { __meterLen(Array.prototype, m); });",
     "     'toReversed', 'toSpliced', 'with'].forEach(function(m) { __amSlotFirst(Array.prototype, m); __meterLen(Array.prototype, m); }); ['map', 'filter', 'flatMap'].forEach(function(m) { __amSlotFirst(Array.prototype, m); }); ['slice', 'substring', 'substr', 'padStart', 'padEnd'].forEach(__amTextFirst);"],
    ["    __msort('sort');", "    __amSlotFirst(Array.prototype, 'sort'); __msort('sort');"],
    ["     'substring', 'substr', 'split', 'trim',", "     'substring', 'substr', 'trim',"],
    ["    __msort('toSorted');", "    __amSlotFirst(Array.prototype, 'toSorted'); __msort('toSorted');"],
    ["             'fill', 'toReversed', 'with'].forEach(function(m) { __meterLen(__TAProto, m); });",
     "             'fill', 'toReversed', 'with'].forEach(function(m) { __amSlotFirst(__TAProto, m); __meterLen(__TAProto, m); }); ['sort', 'toSorted', 'filter'].forEach(function(m) { __amSlotFirst(__TAProto, m); });"],
    ['            var __taset = __TAProto.set;', '            var __taset = __amViewSetter(__TAProto.set);'],
    // The Object statics are built in the harness, under their legacy wrapper.
    ['        var orig = Object[name];', '        var orig = __amObjectMaker(name, Object[name]);'],
    ['            try { __allocGas(toLen(r)); } catch (e) {}', '            __amResultGas(toLen, r);'],
    ['        var __jparse = JSON.parse;', '        var __jparse = __amJsonParse(JSON.parse);'],
    // JSON.stringify copies every value it walks, whether or not it looks inert, and a
    // raw JSON value, which only the native makes and nothing can change, stays itself.
    ['        var forceDirty = (repFn !== null);', '        var forceDirty = true;'],
    ['        if (__isArray(v)) return __RSF_ARR;', '        if (__amIsRaw(v)) { __rsfLeaf = v; return __RSF_LEAF; } if (__isArray(v)) return __RSF_ARR;'],
    ['                __allocGas(text.length);\n                __guardParseDepth(text);',
     '                __allocGas(text.length); __amParse(text);\n                __guardParseDepth(text);'],
    ['                __allocGas(s.length);\n                __guardParseDepth(s);',
     '                __allocGas(s.length); __amParse(s);\n                __guardParseDepth(s);'],
    ['        var Orig = Ctor.prototype[method];\n        if (typeof Orig !== \'function\') return;\n' +
        '        __lockMethod(Ctor.prototype, method, function() {\n            __gas(1);',
     "        var Orig = Ctor.prototype[method]; if (nm === 'WeakMap') __amRawWeakSet = Orig; else if (nm === 'Map' && method === 'set') __amRawMapSet = Orig;\n        if (typeof Orig !== 'function') return;\n" +
        "        __lockMethod(Ctor.prototype, method, function() {\n            __gas(1); __amSlots(method === 'set' ? 4 : 3); if (nm === 'Map' || nm === 'Set') __amLookup(this, arguments[0], nm === 'Map' ? __amMapSize : __amSetSizeGet);"],
    ['                __allocGas(__sizeOf(this) + __sizeOf(other));',
     '                __allocGas(__sizeOf(this) + __sizeOf(other)); __amSlots(3 * (__sizeOf(this) + __sizeOf(other)));'],
    ['    var __aconcat = Array.prototype.concat;', "    var __aconcat = __amMethodMaker('concat', Array.prototype.concat);"],
    // Installed under the legacy replace meter, which then wraps it.
    ['    // the legacy receiver-length charge replays byte-for-bit.',
     "    __defProp(String.prototype, 'replaceAll', { value: __amMatchSlots(String.prototype.replaceAll), writable: true, configurable: true, enumerable: false }); " +
        "__defProp(String.prototype, 'replace', { value: __amMatchSlots(String.prototype.replace, true), writable: true, configurable: true, enumerable: false });"],
    ["            var r = __iterToArray.apply(this, arguments);\n            if (r && typeof r.length === 'number') __allocGas(r.length);",
     "            var r = __amApply(__amToList, this, arguments);\n" +
        "            if (r && typeof r.length === 'number') __allocGas(r.length);"],
    // The legacy or observable-input wrapper keeps its own charge and calls this one.
    ['    var __fill = Array.prototype.fill;', "    var __fill = __amMethodMaker('fill', Array.prototype.fill);"],
    // flat, join, TypedArray join and JSON.stringify (allocation_meter_output.js).
    ...OUTPUT_EDITS,
    // String concat; armed beside the observable native-input meter, which rewrites
    // this block, select.js drops this edit and rewrites that meter's line instead.
    STRING_CONCAT_EDIT,
    // Strings, spreads, caught errors, constructors and host results
    // (allocation_surface/syntax_hooks.js).
    ...SYNTAX_EDITS,
    ...MATH_EDITS,
    // Key lists paid before they are built (allocation_surface/paid_sources.js).
    ...KEY_LIST_EDITS,
    SPREAD_METER_EDIT,
];

// The price table wrappers go in last, outside every other rule's wrapper.
const HELPERS = COPY_HELPERS + CORE_HELPERS + SINK_HELPERS + SOURCE_HELPERS + PLAIN_HELPERS + ARRAY_HELPERS + OUTPUT_HELPERS + SYNTAX_HELPERS + WORK_HELPERS + NUMBER_HELPERS + WRAPPER_HELPERS;

const LABEL = 'allocation meter';

// The per-element meter replaces the legacy Set algebra wrappers with its own, so
// armed beside it the same slot charge rides on its size charges and on every key
// a set-like yields past its claimed size.
const PER_ELEMENT_EDITS = [
    ['                __allocGas(thisSize + __pemCall(__pemSizeGet, other));\n',
     '                __allocGas(thisSize + __pemCall(__pemSizeGet, other)); __amSlots(3 * (thisSize + __pemCall(__pemSizeGet, other))); __amWork(' + BUCKET_WORK + ' * thisSize * __pemCall(__pemSizeGet, other));\n'],
    ['            __allocGas(thisSize + claim);\n',
     '            __allocGas(thisSize + claim); __amSlots(3 * (thisSize + (claim > 0 ? claim : 0)));\n'],
    // The receiver is copied after the set-like's getters and its keys method have run, and
    // an intersection keeps each element its has method was asked about, so what either adds
    // to the receiver is paid before the copy or as it is asked for.
    ["            var tally = { walked: 0, pending: 0, claimed: claim > 0 ? claim : 0 };\n",
     "            var tally = { walked: 0, pending: 0, claimed: claim > 0 ? claim : 0, set: this, held: thisSize, asked: 0 };\n"],
    ['                has: function(k) { return __pemCall(hasFn, other, k); },\n',
     '                has: function(k) { if (++tally.asked > tally.held) __gas(' + (1 + 3 * SLOT) + '); return __pemCall(hasFn, other, k); },\n'],
    ['            try {\n                return __pemCall(orig, this, record);\n',
     '            try {\n                __amSetGrown(tally); return __pemCall(orig, this, record);\n'],
    ['            var nextFn = it.next;\n            if (typeof nextFn', '            var nextFn = it.next; __amSetGrown(tally);\n            if (typeof nextFn'],
    // String.raw builds its result one segment at a time, two string nodes each.
    ['        if (count === 0) return \'\';\n        __allocGas(count);\n',
     '        if (count === 0) return \'\';\n        __allocGas(count); __amSlots(4 * count);\n'],
    // Each key a set-like yields is looked up in the receiver.
    ['                next: function() {\n', '                next: function() { __amWork(' + BUCKET_WORK + ' * tally.held);\n'],
    ['tally.pending = 0; __gas(256); }', 'tally.pending = 0; __gas(256 * ' + (1 + 3 * SLOT) + '); }'],
    ['var left = tally.pending; tally.pending = 0; __gas(left); }',
     'var left = tally.pending; tally.pending = 0; __gas(left * ' + (1 + 3 * SLOT) + '); }'],
    // An iterator helper step returns a fresh result object.
    ['        __gas(1);\n        return __pemCall(__pemHelperNext, this);\n', '        __gas(9);\n        return __pemCall(__pemHelperNext, this);\n'],
];

// This rule alone applied to a harness source (derivation.js).
function buildAllocationMeterHarness(source) {
    return strictPass(deriveHarness(source, [{ label: LABEL, edits: EDITS, helpers: HELPERS }]));
}

// Armed beside the native stack rule, its __gas replacement dispatches the same
// operation codes.
const NATIVE_STACK_GAS = ['function __nstGas(n, c) {',
    "function __nstGas(n, c) { __amTicks++; if (typeof n === 'string') return __amOp(n, c, arguments[2]);"];

// Armed beside the re-entrant JSON.stringify rule, whose wrapper replaces the legacy
// one, the native it captures takes the same output charge.
const REENTRY_STRINGIFY = ['var __rsfNativeStringify = JSON.stringify;',
    'var __rsfNativeStringify = __amStringifyNative(JSON.stringify);'];

module.exports = {
    LABEL, EDITS, HELPERS, PER_ELEMENT_EDITS, NATIVE_STACK_GAS, REENTRY_STRINGIFY, OBJECT_UNITS,
    STRING_CONCAT_EDIT, ONIM_STRING_CONCAT, SPREAD_METER_EDIT, TONUMBER_SPREAD_METER, LOCK_EDIT, HOST_RESULT, TONUMBER_HELPERS, NATIVE_STACK_TEXT,
    buildAllocationMeterHarness,
};
