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
 * XChain VM: allocation prices of syntax and of the harness's own helpers
 *
 * What a contract allocates without naming a builtin, through the syntax helpers
 * the metering transform calls:
 *   - strings: a concat or template result is paid by its full length when it
 *     is made, because any later read can flatten it into a fresh copy;
 *   - spreads: each source is copied element by element, paid as it is copied;
 *     what the metering transform already charged for a source is credit the
 *     helper draws on first (__amPaid, __amUse);
 *   - caught errors: the engine builds the error and its message;
 *   - arguments objects, wherever one can be read, are paid per slot and have
 *     their own iterator method replaced by the priced one;
 *   - error constructors and strings a host call returns;
 *   - TypedArray, buffer and collection constructors, whose length charge
 *     leaves out the object itself.
 * Each edit stays on its own harness line, so no line number moves.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { ALLOCATION_SLOT_GAS: SLOT, PROPERTY_GAS: PROPERTY, TEXT_CHARS_PER_GAS, TEXT_PART_CHARS } = require('../../../metering/allocation_costs.js');
const { ARRAY_GAS } = require('./plain_makers.js');

// The harness expression for the gas a count of characters costs, rounded up.
const textGas = (chars) => '((' + chars + ' + ' + (TEXT_CHARS_PER_GAS - 1) + ') / ' + TEXT_CHARS_PER_GAS + ' | 0)';

// An error object, its message slot and its hidden stack holder.
const ERROR_GAS = 8;
// An arguments object, its slot store and its replaced iterator method.
const ARGUMENTS_GAS = 12;
// The object an object spread builds, and a buffer or view before its bytes.
const OBJECT_GAS = 2;
const VIEW_GAS = 8;
// The most arguments one call can carry: 64 per depth unit, at most 256 units.
const ARGUMENTS_MAX = 16384;

const LOCK_EDIT = ['        try { __defProp(obj, name, { value: fn, writable: false, configurable: false, enumerable: false }); } catch(e) {}\n    };',
    '        __amLock(obj, name, fn);\n    };'];

const SYNTAX_EDITS = [
    LOCK_EDIT,
    ["    __lockGlobal('__concat', function(a, b) {\n        var r = a + b;",
     "    __lockGlobal('__concat', function(a, b) {\n        var r = a + b; if (typeof r === 'string') { __gas(" + textGas('r.length') + "); return r; }"],
    // With a fourth argument the old value was read already, ahead of the operand.
    ["    __lockGlobal('__setconcat', function(obj, key, b) {\n        var a = obj[key];\n        var r = a + b;",
     "    __lockGlobal('__setconcat', function(obj, key, b) {\n        var a = arguments.length > 3 ? b : obj[key]; if (arguments.length > 3) b = arguments[3];\n        var r = a + b; return __amSetText(obj, key, r);"],
    ['        var b = rhsThunk();\n        var r = a + b;',
     '        var b = rhsThunk();\n        var r = a + b; return __amSetText(obj, key, r);'],
    // Each part is paid as it is joined.
    ["        var r = '', maxLen = 0;", "        var r = '', maxLen = 0, due = 0; parts = __amList(parts);"],
    ["            var s = '' + parts[i];", "            var s = '' + parts[i]; if ((due += s.length + " + TEXT_PART_CHARS + ") >= 4096) { __gas(" + textGas('due') + "); due = 0; }"],
    ['        var grew = r.length - maxLen;', '        if (due > 0 || r.length === 0) __gas(' + textGas('due') + '); return r; var grew = r.length - maxLen;'],
    ['    var __tagInvoke = function(thisArg, fn, cooked, raw, exprs) {',
     '    var __tagInvoke = function(thisArg, fn, cooked, raw, exprs) { if (__amIsObj(cooked)) cooked = __amList(cooked); exprs = __amList(exprs);'],
    ['        var r = [], spread = 0;', '        var r = [], spread = 0; __amUse(' + ARRAY_GAS + '); segments = __amList(segments);'],
    ['                var a = [...val];', '                var a = __amDrain(val);'],
    ['                r.length = r.length + 1;', '                r.length = r.length + 1; __amUse(' + SLOT + ');'],
    ['        var r = {}, spread = 0;', '        var r = {}, spread = 0; __amUse(' + OBJECT_GAS + '); targets = __amList(targets);'],
    ['                    spread += ks.length;', '                    spread += ks.length; __amUse(' + PROPERTY + ' * ks.length + ' + SLOT + ' * __amIndexSlots(ks));'],
    ['                r[val[0]] = val[1];', '                var pk = val[0], pv = val[1]; __amUse(' + PROPERTY + ' + __amKeyGas(pk)); __amStore(r, pk, pv);'],
    ['        var Wrapped = function(a) {\n            // A number arg is a fresh allocation',
     '        var Wrapped = function(a) { __gas(' + VIEW_GAS + '); __amBufferArgs(nm, arguments); a = arguments[0];\n            // A number arg is a fresh allocation'],
    ['        var Wrapped = function(a) {\n            // First arg is the iterable initializer',
     '        var Wrapped = function(a) { if (__amReady) return __amCollect(nm, Orig, a);\n            // First arg is the iterable initializer'],
    ['            if (jsonResult === undefined || jsonResult === null) return jsonResult;',
     "            if (jsonResult === undefined || jsonResult === null) return jsonResult; __amHostText(jsonResult);"],
];

// The same changes in text other rules bring with them (../select.js).
const HOST_RESULT = [
    SYNTAX_EDITS[SYNTAX_EDITS.length - 1],
    // The argument list is harness bookkeeping, copied at the length meter's own price.
    ['Array.prototype.slice.call(arguments)', '__amCall(__amListSlice, arguments)'],
];
const TONUMBER_HELPERS = [
    // The forms that take values where the thunked ones take functions (tonumber_transform.js):
    // 'v' an operation, 'c' one on a member, 'u' a step, 'o' a step that returns the old
    // value and keeps the next for 'n', which runs at once, and 'f' its first argument. 'e' is
    // === or !==, and 'q' the value of a switch case, each paid by the text it compares.
    ['    var __tnDispatch = function(target, key, rhsThunk, kind, op, setter) {\n',
     '    var __tnNext; var __tnDispatch = function(target, key, rhsThunk, kind, op, setter) {\n' +
        "        if (kind === 'v') return __tnCalculate(target, key, op);\n" +
        "        if (kind === 'e') { __amSameText(target, key); return op === '===' ? target === key : target !== key; }\n" +
        "        if (kind === 'q') { if (typeof target === 'string') __amWork(target.length); return target; }\n" +
        "        if (kind === 'f') return target;\n" +
        "        if (kind === 'n') { target = __tnNext; __tnNext = undefined; return target; }\n" +
        "        if (kind === 'u') { target = __tnInput(target); return op === '++' ? ++target : --target; }\n" +
        "        if (kind === 'o') { target = +__tnInput(target); __tnNext = target; if (op === '++') __tnNext++; else __tnNext--; return target; }\n" +
        "        if (kind === 'c') { rhsThunk = __tnCalculate(rhsThunk, setter, op); __tnStore(target, key, 'm', null, rhsThunk); return rhsThunk; }\n"],
    // Each remembered source text is an entry of a table that lives as long as the call.
    // The first call, which the metering puts ahead of every contract statement, fills it;
    // a later one pays the same and changes nothing.
    ['    var __tnRememberSources = function(pairs) {', '    var __tnSourcesSet = false; var __tnRememberSources = function(pairs) { var sealed = __tnSourcesSet; __tnSourcesSet = true;'],
    ['            __tnCall(__tnSourceSet, __tnSourceMap, pairs[i][0], pairs[i][1]);', '            { __amSlots(5); if (!sealed) __tnCall(__tnSourceSet, __tnSourceMap, pairs[i][0], pairs[i][1]); }'],
    ['else target[key] = value;', 'else { var p = __amKeyOf(key); __amStore(target, p, __amCharge(target, p, value)); }'],
    ["            return op === '==' ? a == b : a != b;", "            __amSameText(a, b); return op === '==' ? a == b : a != b;"],
    ["if (!(typeof a === 'string' && typeof b === 'string')) { __tnCharge(a); __tnCharge(b); }",
     "if (!(typeof a === 'string' && typeof b === 'string')) { __tnCharge(a); __tnCharge(b); } else __amWork(a.length < b.length ? a.length : b.length);"],
    ["if (op === '%' || op === '%=') return a % b;", "if (op === '%' || op === '%=') { __amRemainder(a, b); return a % b; }"],
    // Fixed argument lists, so a Math call runs no array iterator.
    ['            return orig(...args);', '            return args.length === 1 ? orig(args[0]) : (args.length === 2 ? orig(args[0], args[1]) : __amRawApply(orig, undefined, args));'],
];
const NATIVE_STACK_TEXT = [
    // The price wrapper goes over this bind, then takes its lock (wrapper.js).
    ['"bind", { value: __nstBind, writable: false, configurable: false,', '"bind", { value: __nstBind, writable: false, configurable: true,'],
    ['if (arguments.length > 1 && __nstIsOverflow(c)) __nstFault();',
     'if (arguments.length > 1 && __nstIsOverflow(c)) __nstFault(); if (arguments.length > 1) n += __amCaughtGas(c);'],
    ['__nstUsedAdd(__nstUsed, c); if (__nstGetProto(c)', '__nstUsedAdd(__nstUsed, c); __amEngineError(c); if (__nstGetProto(c)'],
    // AggregateError copies its iterable into an errors array.
    ['function __nstWrapError(I, parent) {', 'function __nstWrapError(I, parent) { var __amAgg = I.name === "AggregateError";'],
    ['var e = new I(a, b, arguments[2]);', 'if (!__stackPoison) __gasRef.applySync(undefined, [' + ERROR_GAS + ']); if (__amAgg) a = __amErrorItems(a); var e = new I(a, b, arguments[2]);'],
    ['var r = [], spread = 0;', 'var r = [], spread = 0; __amUse(' + ARRAY_GAS + '); segments = __amList(segments);'],
    ['var a = [...val];', 'var a = __amDrain(val);'],
    ['r.length = r.length + 1;', 'r.length = r.length + 1; __amUse(' + SLOT + ');'],
];

const SYNTAX_HELPERS = `    // ----- allocation meter: syntax prices -----
    // Collections the harness builds for itself are not the contract's to pay for.
    var __amReady = false;
    var __amLocks, __amPricedValues, __amPricedNexts = [], __amListSlice = __amArrProto.slice;
    // Locks taken while the harness installs are recorded and applied at the end, so
    // the price table can still wrap what they hold. A second lock of one property
    // failed silently before and is ignored here.
    function __amLock(obj, name, fn) {
        try {
            var d = Object.getOwnPropertyDescriptor(obj, name);
            if (d && !d.writable) return;
            __defProp(obj, name, { value: fn, writable: false, configurable: true, enumerable: false });
        } catch (e) { return; }
        if (!__amLocks) __amLocks = [];
        __amLocks[__amLocks.length] = obj; __amLocks[__amLocks.length] = name;
    }
    function __amApplyLocks() {
        for (var i = 0; i < __amLocks.length; i += 2)
            __defProp(__amLocks[i], __amLocks[i + 1], { writable: false, configurable: false });
    }
    // Credit: slots an operation code charged ahead of the helper that copies them.
    // Every unit was paid, so drawing on it later never lets a copy go unpaid.
    var __amCredit = 0;
    function __amPaid(n) { if (n > 0) { __gas(n); __amCredit += n; } }
    function __amUse(n) {
        if (__amCredit >= n) { __amCredit -= n; return; }
        n -= __amCredit; __amCredit = 0;
        __gas(n);
    }
    function __amSetText(obj, key, r) {
        if (typeof r === 'string') __gas(${textGas('r.length')});
        var p = __amKeyOf(key);
        __amStore(obj, p, __amCharge(obj, p, r));
        return r;
    }
    function __amKeyGas(k) {
        var i = __amIsObj(k) ? 1024 : __amIndex(k);
        return i >= 0 ? ${SLOT} * (i < 1025 ? i + 1 : 1025) : 0;
    }
    // Slots an item of a spread source takes: its own, and the pair a Map makes, a Set's
    // step, or the number a view reads.
    function __amItemSlots(x) {
        if (!__amIsObj(x) || __isArray(x)) return 1;
        if (__amIsView && __amIsView(x)) return 3;
        if (__amIsMap(x)) return 4;
        try { __amCall(__amSetSizeGet, x); return 2; } catch (e) { return 1; }
    }
    // [...val], one element at a time, each paid before the next is read. The source can
    // have grown since its operation code measured it, so every item draws its full price.
    function __amDrain(val) {
        var out = __amNullArray(), n = 0, i, per = ${SLOT} * __amItemSlots(val);
        if (__isArray(val) && !__getOwnDesc(val, __amIterSym) && __getProto(val) === __amArrProto &&
            __getOwnDesc(__amArrProto, __amIterSym).value === __amPricedValues &&
            __getOwnDesc(__amIterProtos[0], 'next').value === __amPricedNexts[0]) {
            __amUse(${SLOT} * (n = val.length));
            for (i = 0; i < val.length; i++) { if (i >= n) __amUse(${SLOT}); out[i] = val[i]; }
            return out;
        }
        if (val === null || val === undefined) return [...val];
        var make = val[__amIterSym];
        if (typeof make !== 'function')
            return __amCall(__amLookupGetter, val, __amIterSym) === undefined ? [...val] : [...{ [__amIterSym]: make }];
        var it = __amCall(make, val);
        if (!__amIsObj(it)) throw new __amTypeError('Result of the Symbol.iterator method is not an object');
        var next = it.next;
        for (i = 0; i < __amPricedNexts.length; i++) if (next === __amPricedNexts[i]) next = __amIterNexts[i];
        for (;;) {
            var r = __amCall(next, it);
            if (!__amIsObj(r)) throw new __amTypeError('Iterator result ' + __amText(r) + ' is not an object');
            if (r.done) return out;
            __amUse(per);
            out[n++] = r.value;
        }
    }
    // A caught engine error: the object, and the message built for it.
    function __amCaughtGas(e) {
        if (e === null || typeof e !== 'object') return 0;
        var d = __getOwnDesc(e, 'message');
        return ${ERROR_GAS} + (d && typeof d.value === 'string' ? d.value.length : 0);
    }
    // The items an AggregateError copies, a slot each, paid first or as they are drained.
    function __amErrorItems(items) { return items === undefined || items === null ? items : __amPlainIterable(items, ${SLOT}); }
    function __amIsBuffer(v) { try { __amCall(__amBufLen, v); return true; } catch (e) { return false; } }
    function __amIsArguments(v) {
        if (!__amIsObj(v) || __isArray(v)) return false;
        var d = __getOwnDesc(v, __amIterSym);
        return !!d && (d.value === __amArrValues || d.value === __amPricedValues);
    }
    // An arguments object: its slots, and the priced iterator method in place of the
    // engine's own, which no prototype change can reach.
    function __amArgumentsPrice(v) {
        if (!__amIsArguments(v)) return v;
        __gas(${ARGUMENTS_GAS} + ${PROPERTY} * __amDataLength(v));
        return __amArgumentsPatch(v);
    }
    function __amArgumentsPatch(v) {
        var d = __getOwnDesc(v, __amIterSym);
        if (d && d.value === __amArrValues && d.writable) { d.value = __amPricedValues; __defProp(v, __amIterSym, d); }
        return v;
    }
    // A computed read. Only the key 'arguments' can make a fresh object.
    function __amRead(o, k) {
        if (o === null || o === undefined) return o[k];
        if (__amIsObj(k)) k = __amKeyOf(k);
        return k === 'arguments' ? __amArgumentsPrice(o[k]) : o[k];
    }
    // The key list a for-in builds before its first pass: a slot and a string for each
    // key of the object and of everything it inherits from.
    function __amForIn(o) {
        for (var p = o, steps = 0; p !== null && p !== undefined; p = __getProto(p)) {
            if (++steps > 2) __gas(1);
            var n = __isArray(p) ? p.length : __amVirtualKeys(p);
            if (n > 0) __gas(${2 * SLOT} * n);
            if (typeof p === 'string' || __isArray(p) || (__amIsView && __amIsView(p))) continue;
            var own = __okeys(p).length;
            if (own > n) __gas(${2 * SLOT} * (own - n));
        }
        return o;
    }
    // A key read where the holder is out of reach (an optional chain, super, a
    // pattern): the key 'arguments' pays for the longest argument list there is.
    function __amReadKey(k) {
        if (__amIsObj(k)) k = __amKeyOf(k);
        if (k === 'arguments') __gas(${ARGUMENTS_GAS + PROPERTY * ARGUMENTS_MAX});
        return k;
    }
    // A computed name: an index can open an element gap, and a function defined under
    // it copies the text of a name or of a symbol's description into its own name.
    function __amName(k) {
        if (__amIsObj(k)) k = __amKeyOf(k);
        var i = __amIndex(k);
        if (i >= 0) __gas(__amKeyGas(k));
        else __gas(typeof k === 'string' ? k.length : (typeof k === 'symbol' ? __amSymbolText(k) : 1));
        return k;
    }
    // A buffer or view length given as a string or another primitive is converted
    // first, so the byte charge sees the number. A resizable buffer reserves its
    // maximum when it is made; the option is read once.
    function __amBufferArgs(name, args) {
        // Any source but a buffer or another view is read once into a plain list of numbers.
        if (name !== 'ArrayBuffer' && __amReady && __amIsObj(args[0]) && !__amIsView(args[0]) && !__amIsBuffer(args[0])) args[0] = __amItems(__amPlainList(args[0], ${SLOT}, true));
        if (args.length && typeof args[0] !== 'number' && (name === 'ArrayBuffer' || !__amIsObj(args[0]))) args[0] = __amNum(args[0]);
        if (name !== 'ArrayBuffer' && args.length > 1 && __amIsBuffer(args[0])) { args[1] = __amWorded(args[1]); if (args.length > 2) args[2] = __amWorded(args[2]); }
        var o = args[1];
        if (name !== 'ArrayBuffer' || !__amIsObj(o)) return;
        var m = o.maxByteLength;
        if (m === undefined) { args[1] = undefined; return; }
        m = __amNum(m);
        __gas(m);
        args[1] = { maxByteLength: m };
    }
    // Text a host call returns; a JSON value starts with its own mark and is paid by JSON.parse.
    function __amHostText(v) {
        if (typeof v === 'string' && __amCall(__amCharCodeAt, v, 0) !== 1) __gas(${textGas('v.length')});
    }
    function __amElementCount(o) {
        return __isArray(o) ? o.length : (__amCall(__amHighGet, __amHigh, o) || 0);
    }
    // ----- end allocation meter syntax prices -----
`;

module.exports = {
    ARGUMENTS_GAS, ARGUMENTS_MAX, LOCK_EDIT, SYNTAX_EDITS, SYNTAX_HELPERS, HOST_RESULT, TONUMBER_HELPERS, NATIVE_STACK_TEXT,
};
