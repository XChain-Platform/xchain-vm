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
 * XChain VM: allocation meter harness helpers
 *
 * Helper text the allocation meter rule (allocation_meter.js) inserts before
 * the harness closing line. Every helper an edited legacy line calls is a
 * function declaration, so it is hoisted and defined wherever that line runs.
 * Install loops are plain for loops: the metered builtins must not charge
 * harness installation.
 ********************************************************************/
// @ts-nocheck
'use strict';

const costs = require('../../metering/allocation_costs.js');

const { ALLOCATION_BASE_GAS: BASE, ALLOCATION_SLOT_GAS: SLOT, PROPERTY_GAS: PROPERTY } = costs;

const { ARGUMENTS_GAS, ARGUMENTS_MAX } = require('./allocation_surface/syntax_hooks.js');

const { OBJECT_UNITS, ARRAY_GAS } = require('./allocation_surface/plain_makers.js');

const HELPERS = `    // ----- allocation meter (armed harness only) -----
    var __amCharCodeAt = String.prototype.charCodeAt;
    var __amStrValueOf = String.prototype.valueOf;
    var __amArrProto = Array.prototype, __amFreshSymbol = Symbol;
    var __amIsView = typeof ArrayBuffer === 'function' ? ArrayBuffer.isView : null;
    var __amHigh = new WeakMap();
    var __amHighGet = WeakMap.prototype.get;
    // The native WeakMap and Map set, kept by the edited collection-meter install line.
    var __amRawWeakSet, __amRawMapSet, __amMapGet = Map.prototype.get, __amMap = Map;
    function __amAllocGas(n) { if (n > 0) __gas(n); }
    function __amSlots(n) { if (typeof n === 'number' && n > 0) __gas(n * ${SLOT}); }
    // The length of an argument list, and the longest one there is where only contract
    // code could answer.
    function __amDataLength(o) {
        var n = __amReadLength(o);
        return n >= 0 ? n : ${ARGUMENTS_MAX};
    }
    function __amStringOf(v) {
        if (typeof v === 'string') return v;
        try { return __amCall(__amStrValueOf, v); } catch (e) { return null; }
    }
    // Pieces a string split can return: exact for a string separator, the string
    // length plus one otherwise. Each piece is a slot plus a string header.
    function __amOccurrences(s, sep) {
        var count = 0, first = __amCall(__amCharCodeAt, sep, 0), m = sep.length;
        __amScan(s.length, m);
        for (var i = 0; i + m <= s.length; i++) {
            if (__amCall(__amCharCodeAt, s, i) !== first) continue;
            var j = 1;
            while (j < m && __amCall(__amCharCodeAt, s, i + j) === __amCall(__amCharCodeAt, sep, j)) j++;
            // Each comparison is paid, so a long near-miss separator costs its scan.
            __amDue(j);
            if (j === m) { count++; i += m - 1; }
        }
        __amPay();
        return count;
    }
    function __amSplit(s, args) {
        var sep = args[0], pieces;
        if (sep !== undefined && typeof sep !== 'string') pieces = s.length + 1;
        else if (sep === undefined) pieces = 1;
        else if (sep.length === 0) pieces = s.length;
        else pieces = 1 + __amOccurrences(s, sep);
        if (typeof args[1] === 'number' && args[1] >= 0 && args[1] < pieces) pieces = args[1];
        __gas(${ARRAY_GAS}); __amSlots(2 * pieces);
    }
    // JSON.parse: every container is a fresh object, every comma or colon a slot,
    // every quote half a string header, and a key that is an index the element gap it
    // can open (a key written with an escape may be any index); counted from the text
    // before parsing.
    function __amParse(t) {
        if (typeof t !== 'string') return;
        var opens = 0, slots = 0, inStr = false, idx = -1, digits = 0;
        for (var i = 0; i < t.length; i++) {
            var c = __amCall(__amCharCodeAt, t, i);
            if (c === 123 || c === 91) opens++;
            else if (c === 44 || c === 58 || c === 34) slots++;
            if (!inStr) {
                if (c === 34) { inStr = true; idx = 0; digits = 0; }
                else if (c === 58 && idx >= 0) { if (digits > 0) slots += idx < 1024 ? idx + 1 : 1025; idx = -1; }
                else if (c === 44) idx = -1;
            }
            else if (c === 34) inStr = false;
            else if (c === 92) { i++; if (idx >= 0) { idx = 1024; digits = 1; } }
            else if (idx >= 0) { if (c >= 48 && c <= 57 && ++digits < 11 || idx === 1024) idx = idx < 1024 ? idx * 10 + c - 48 : idx; else idx = -1; }
        }
        if (opens + slots > 0) __gas(opens * ${BASE + SLOT} + slots * ${SLOT});
    }
    function __amIndex(k) {
        if (typeof k === 'bigint') k = '' + k;
        var idx = typeof k === 'number' ? k : (typeof k === 'string' && k.length > 0 && k.length < 11 ? +k : -1);
        return idx >= 0 && idx < 4294967295 && idx % 1 === 0 ? idx : -1;
    }
    // An index write past an object's elements grows its store by up to the gap
    // (beyond 1024 the store turns sparse instead), so the gap is charged before the
    // write: from an array's length, or from the highest index charged so far.
    function __amIndexGrow(o, k) {
        if (o === null || (typeof o !== 'object' && typeof o !== 'function')) return;
        var idx = __amIndex(k);
        if (idx < 0 || (__amIsView && __amIsView(o))) return;
        if (__isArray(o)) { var g = idx + 1 - o.length; if (g > 0) __amGapSlots(g, o.length); return; }
        var hi = __amCall(__amHighGet, __amHigh, o) || 0;
        if (idx + 1 <= hi) return;
        var gap = idx + 1 - hi;
        __amGapSlots(gap, hi);
        __amCall(__amRawWeakSet, __amHigh, o, idx + 1);
    }
    // Past the sparse limit the elements held so far move into a dictionary of up to
    // three words an entry at a third full.
    function __amGapSlots(gap, held) { __amSlots(gap < 1025 ? gap : 1025 + 2 * held); }
    function __amLengthGrow(o, v) {
        if (!__isArray(o)) return;
        var n = typeof v === 'number' ? v : (typeof v === 'string' ? +v : 0);
        if (n > o.length) __amSlots(n - o.length);
    }
    // The element store a fresh object takes for these keys: up to the highest index
    // plus one, and at most the sparse limit above each index key (an object key may
    // name any index, so it counts as one at that limit).
    function __amIndexSlots(keys) {
        var hi = -1, n = 0;
        for (var i = 0; i < keys.length; i++) {
            var x = __amIsObj(keys[i]) ? 1024 : __amIndex(keys[i]);
            if (x >= 0) { n++; if (x > hi) hi = x; }
        }
        return hi < 0 ? 0 : (hi + 1 < n * 1025 ? hi + 1 : n * 1025);
    }
    // An object spread or object rest copies every own key of its source, and the
    // copy takes the source's element gaps. Virtual keys are paid before they are
    // listed; pay is __amPaid where the harness helper draws on the credit.
    function __amKeyedSpread(x, pay) {
        if (typeof x === 'string') { pay(${SLOT} * 2 * x.length); return; }
        if (!__amIsObj(x)) return;
        var v = __amVirtualKeys(x);
        if (v > 0) pay(${PROPERTY + SLOT} * v);
        var ks = __okeys(x);
        pay(${PROPERTY} * ks.length + ${SLOT} * __amIndexSlots(ks) - ${PROPERTY + SLOT} * v);
    }
    // The part of that price a hand-made call of the spread helper has not paid yet.
    function __amUseVirtual(x) {
        var v = __amVirtualKeys(x), due = ${PROPERTY + SLOT} * v - __amCredit;
        if (v > 0 && due > 0) __amPaid(due);
    }
    function __amIsMap(x) {
        try { __amCall(__amMapSize, x); return true; } catch (e) { return false; }
    }
    function __amSetSize(x) {
        if (x === null || typeof x !== 'object') return 0;
        try { return __amCall(__amMapSize, x); } catch (e) {}
        try { return __amCall(__amSetSizeGet, x); } catch (e) {}
        return 0;
    }
    // What a set gained since it was last paid for.
    function __amSetGrown(tally) {
        var n = __amCall(__amSetSizeGet, tally.set);
        if (n > tally.held) { __gas(${1 + 3 * SLOT} * (n - tally.held)); tally.held = n; }
    }
    // Operation codes the metering transform passes to __gas as a string first
    // argument, ahead of the allocation they price (allocation_meter_sinks.js holds
    // the write sinks and spread sources).
    function __amOp(op, a, b) {
        if (op === 't' || op === 'T') return __amSinkFor(op === 'T', a, b);
        if (op === 'tk') return __amSinkKey();
        if (op === 'm') { __amMember = a; __amMemberKey = b; return a; }
        if (op === 'mk') return __amMemberKey;
        if (op === 'mv') return __amMemberValue();
        if (op === 's') return __amSpreadSource(a);
        if (op === 'r') { __amSpreadSource(a); return a; }
        // 'O' feeds the harness spread helper, which draws on what is paid here; 'o' a
        // copy the engine makes itself.
        if (op === 'O') { __amKeyedSpread(a, __amPaid); return a; }
        if (op === 'o') { __amKeyedSpread(a, __amAllocGas); return a; }
        // The source of an object rest, after every other part of its pattern has run. The
        // key is new each time, so no contract can have put a property under it.
        if (op === 'z' || op === 'Z') { __amKeyedSpread(op === 'Z' ? __amTakeRest() : a, __amAllocGas); return __amFreshSymbol(); }
        if (op === 'w') return __amKeepRest(a);
        if (op === 'i') return __amOwnList(a);
        if (op === 'c') return __amName(a);
        if (op === 'q') return __amRead(a, b);
        if (op === 'f') return __amForIn(a);
        if (op === 'l' || op === 'x' || op === 'e') return __amWorkOp(op, a);
        if (op === 'k') return __amReadKey(a);
        if (op === 'a') return __amArgumentsPrice(a.arguments);
        if (op === 'g') { __gas(${ARGUMENTS_GAS} + ${PROPERTY} * __amDataLength(a)); return __amArgumentsPatch(a); }
        __gas(1);
    }
    // split: a hook the separator carries is read once and called as the native calls it;
    // otherwise the receiver, the limit and the separator are each converted once, in the
    // native order, and the native gets only those primitives.
    var __amSplitNative = String.prototype.split, __amSplitSym = Symbol.split;
    __lockMethod(String.prototype, 'split', function() {
        var separator = arguments[0], limit = arguments[1];
        if (this === null || this === undefined) return __amCall(__amSplitNative, this);
        var hook = separator === undefined || separator === null ? undefined : separator[__amSplitSym];
        if (hook !== undefined && hook !== null) return __amHooked(hook, separator, this, limit);
        var s = __amText(this), cut = limit === undefined ? undefined : __amNum(limit) >>> 0, sep = separator === undefined ? undefined : __amText(separator);
        __allocGas(s.length);
        __amSplit(s, [sep, cut]);
        return __amCall(__amSplitNative, s, sep, cut);
    });
    var __amMapSizeDesc = __getOwnDesc(Map.prototype, 'size');
    var __amMapSize = __amMapSizeDesc && __amMapSizeDesc.get;
    var __amSetSizeDesc = __getOwnDesc(Set.prototype, 'size');
    var __amSetSizeGet = __amSetSizeDesc && __amSetSizeDesc.get;

    // Array(n), new Array(n) and every alias or reflective call of the Array binding
    // pay for the slots they create before the native allocates them. The original
    // stays the prototype's owner, so instanceof and the adopted statics hold.
    var __amArrayNative = Array;
    // Strict, so it has no own arguments or caller, as the native has none.
    var __amArrayWrapper = function Array(len) {
        'use strict';
        __gas(${ARRAY_GAS} + ${SLOT} * (arguments.length === 1 && typeof len === 'number' && len > 0 ? len : arguments.length));
        var r = __amArrayNative.apply(undefined, arguments);
        if (new.target !== undefined && new.target !== __amArrayWrapper) __setProto(r, new.target.prototype);
        return r;
    };
    __defProp(__amArrayWrapper, 'prototype', { value: __amArrayNative.prototype, writable: false });
    // Array.from and Array.of are built in the harness (allocation_surface/plain_makers.js).
    var __amFrom = __amArrayNative.from;
    var __amFromMaker = function(items) { return __amArrayFrom(this, items, arguments[1], arguments[2]); };
    var __amStatics = {
        // Unnamed, as the legacy wrapper it stands in for is.
        from: { ''(items) {
            __gas(${ARRAY_GAS});
            return __amApply(__amFromMaker, this, arguments);
        } }[''],
        // A strict method, as the native is: named of, length 0, not constructible.
        of: { of() {
            'use strict';
            __gas(${ARRAY_GAS} + ${SLOT} * arguments.length);
            return __amArrayOf(this, arguments);
        } }.of,
    };
    // The native statics in their own order, with from and of replaced.
    __setProto(__amArrayWrapper, __getProto(__amArrayNative));
    var __amStaticNames = __ownNames(__amArrayNative), __amStaticSyms = __ownSyms(__amArrayNative);
    for (var __amk = 0; __amk < __amStaticNames.length + __amStaticSyms.length; __amk++) {
        var __amKey = __amk < __amStaticNames.length ? __amStaticNames[__amk] : __amStaticSyms[__amk - __amStaticNames.length];
        if (__amKey === 'name' || __amKey === 'length' || __amKey === 'prototype') continue;
        var __amDesc = __getOwnDesc(__amArrayNative, __amKey);
        if (__amKey === 'from' || __amKey === 'of') __amDesc.value = __amStatics[__amKey];
        __defProp(__amArrayWrapper, __amKey, __amDesc);
    }
    __lockMethod(globalThis, 'Array', __amArrayWrapper);

    // groupBy, built in the harness, under a strict method with the native name, length and
    // attributes.
    var __amGroupBy = function(holder) {
        var orig = holder.groupBy;
        if (typeof orig !== 'function') return;
        __defProp(holder, 'groupBy', { value: { groupBy(items, callback) {
            'use strict';
            return __amGrouped(orig, holder === __amMap, items, callback);
        } }.groupBy, writable: true, configurable: true, enumerable: false });
    };
    __amGroupBy(Object);
    __amGroupBy(Map);
    // ----- end allocation meter -----
`;

module.exports = { HELPERS, OBJECT_UNITS };
