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

// A fresh array, with the store its first push makes.
const ARRAY_GAS = 40;

const { ARGUMENTS_GAS } = require('./allocation_surface/syntax_hooks.js');

// Gas per counted unit, by Object enumerator: a slot for each result element,
// plus a key string, a pair array or a descriptor object where one is made.
const OBJECT_UNITS = {
    keys: 2 * SLOT, getOwnPropertyNames: 2 * SLOT, getOwnPropertySymbols: SLOT, values: SLOT,
    entries: SLOT + BASE + 2 * SLOT, getOwnPropertyDescriptors: SLOT + BASE + 4 * SLOT,
    assign: PROPERTY, fromEntries: PROPERTY,
};

const HELPERS = `    // ----- allocation meter (armed harness only) -----
    var __amCharCodeAt = String.prototype.charCodeAt;
    var __amStrValueOf = String.prototype.valueOf;
    var __amArrProto = Array.prototype;
    var __amIsView = typeof ArrayBuffer === 'function' ? ArrayBuffer.isView : null;
    var __amHigh = new WeakMap();
    var __amHighGet = WeakMap.prototype.get;
    // The native WeakMap set, kept by the edited collection-meter install line.
    var __amRawWeakSet;
    var __amUnits = ${JSON.stringify(OBJECT_UNITS)};
    function __amAllocGas(n) { if (n > 0) __gas(n); }
    function __amSlots(n) { if (typeof n === 'number' && n > 0) __gas(n * ${SLOT}); }
    // The length a native reads from o, own or inherited, and 0 where only contract
    // code could answer.
    function __amDataLength(o) {
        var n = __amReadLength(o);
        return n > 0 ? n : 0;
    }
    // fill pays a slot per element of its receiver's data length before it writes.
    function __amFillSlots(native) {
        return function() {
            if (__amIsObj(this)) __amSlots(__amDataLength(this));
            return native.apply(this, arguments);
        };
    }
    function __amStringOf(v) {
        if (typeof v === 'string') return v;
        try { return __amCall(__amStrValueOf, v); } catch (e) { return null; }
    }
    // Pieces a string split can return: exact for a string separator, the string
    // length plus one otherwise. Each piece is a slot plus a string header.
    function __amOccurrences(s, sep) {
        var count = 0, first = __amCall(__amCharCodeAt, sep, 0), m = sep.length;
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
    // The concat native, as the legacy wrapper calls it: the slots its receiver and
    // arguments spread into are charged before the copy, read without running a
    // getter, and any the native makes beyond that count as it returns.
    function __amResultSlots(orig) {
        return function() {
            var n = __amSpreadCount(this);
            for (var i = 0; i < arguments.length; i++) n += __amSpreadCount(arguments[i]);
            __amSlots(n);
            var r = orig.apply(this, arguments);
            if (__isArray(r) && r.length > n) __amSlots(r.length - n);
            return r;
        };
    }
    function __amSpreadCount(x) {
        if (!__amIsObj(x)) return 1;
        if (__isArray(x)) return x.length;
        if (__amCall(__amLookupGetter, x, __amSpreadSym) !== undefined) return __amDataLength(x);
        return x[__amSpreadSym] ? __amDataLength(x) : 1;
    }
    // Under the legacy length meter, which keeps its own wrapper and charge: copying
    // methods pay a slot per element of the receiver, splice and toSpliced one per
    // inserted item, unshift one per argument, and reverse and copyWithin, in place on
    // an array or a typed array, up to the length of any other receiver. The length is
    // read without running a getter. Called while the legacy meters install, so the
    // install itself uses only what exists then.
    function __amSlotKind(name) {
        if (name === 'slice' || name === 'splice' || name === 'toReversed' || name === 'toSpliced' ||
            name === 'toSorted' || name === 'with') return 1;
        if (name === 'reverse' || name === 'copyWithin') return 2;
        return name === 'unshift' ? 3 : 0;
    }
    function __amSlotFirst(obj, name) {
        var kind = __amSlotKind(name), orig = obj[name];
        if (!kind || typeof orig !== 'function') return;
        try { __defProp(obj, name, { value: function() {
            var n = __amDataLength(this);
            if (kind === 1 || (kind === 2 && !__isArray(this) && !(__amIsView && __amIsView(this)))) __amSlots(n);
            if ((name === 'splice' || name === 'toSpliced') && arguments.length > 2) __amSlots(arguments.length - 2);
            if (kind === 3) { __amSlots(arguments.length); __amGrowFrom(this); }
            return orig.apply(this, arguments);
        }, writable: true, configurable: true, enumerable: false }); } catch (e) {}
    }
    function __amObjPre(name, args) {
        var per = __amUnits[name], count = 0;
        if (!per) return 0;
        if (name === 'assign') { for (var i = 1; i < args.length; i++) count += __amPaidKeys(args[i], per); return count; }
        if (name === 'fromEntries') return __amEntriesPre(args, per);
        count = __amPaidKeys(args[0], per);
        // A descriptor map takes the element gaps of its source, unlisted keys included.
        if (name === 'getOwnPropertyDescriptors' && __amIsObj(args[0])) __amSlots(__amIndexSlots(__ownNames(args[0])));
        if (name !== 'getOwnPropertyNames' || !__isArray(args[0])) return count;
        __gas(per);
        return count + 1;
    }
    // fromEntries: an array of entries is paid by its length and the gaps its keys open;
    // a source that iterates through contract code pays per entry as it is drained (-1).
    function __amEntriesPre(args, per) {
        var es = args[0], count = __amPlainCount(es);
        if (count < 0) {
            var paid = __amSource(es, per);
            if (paid === es) return 0;
            args[0] = paid;
            return -1;
        }
        if (!__isArray(es)) return 0;
        if (count > 0) __gas(count * per);
        __amSlots(__amIndexSlots(__amEntryKeys(es)));
        return count;
    }
    function __amObjPost(name, r, pre, args) {
        var per = __amUnits[name];
        if (!per || name === 'assign' || r === null || typeof r !== 'object') return;
        var keys = __isArray(r) ? r : __okeys(r);
        if (name === 'fromEntries' && !__isArray(args[0])) __amSlots(__amIndexSlots(keys));
        if (pre >= 0 && keys.length > pre) __gas((keys.length - pre) * per);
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
        if (x === null || typeof x !== 'object') return;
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
    // The keys of an entries array, read without running a getter.
    function __amEntryKeys(es) {
        var out = __amNullArray();
        if (!__isArray(es)) return out;
        for (var i = 0; i < es.length; i++) {
            var d = __getOwnDesc(es, i), e = d && d.value;
            if (!__isArray(e)) continue;
            var kd = __getOwnDesc(e, 0);
            if (kd && 'value' in kd) out[out.length] = kd.value;
        }
        return out;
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
    // Operation codes the metering transform passes to __gas as a string first
    // argument, ahead of the allocation they price (allocation_meter_sinks.js holds
    // the write sinks and spread sources).
    function __amOp(op, a, b) {
        if (op === 't' || op === 'T') return __amSinkFor(op === 'T', a, b);
        if (op === 'tk') return __amSinkKey();
        if (op === 's') return __amSpreadSource(a);
        if (op === 'r') { __amSpreadSource(a); return a; }
        // 'O' feeds the harness spread helper, which draws on what is paid here; 'o' a
        // copy the engine makes itself.
        if (op === 'O') { __amKeyedSpread(a, __amPaid); return a; }
        if (op === 'o') { __amKeyedSpread(a, __amAllocGas); return a; }
        if (op === 'c') return __amName(a);
        if (op === 'q') return __amRead(a, b);
        if (op === 'f') return __amForIn(a);
        if (op === 'k') return __amReadKey(a);
        if (op === 'a') return __amArgumentsPrice(a.arguments);
        if (op === 'g') { __gas(${ARGUMENTS_GAS} + ${PROPERTY} * __amDataLength(a)); return __amArgumentsPatch(a); }
        __gas(1);
    }
    // split converts its receiver once, then charges its length and the pieces.
    var __amSplitNative = String.prototype.split;
    __lockMethod(String.prototype, 'split', function() {
        if (this == null) return __amSplitNative.apply(this, arguments);
        var s = __amStringOf(this);
        if (s === null) s = __String(this);
        __allocGas(s.length);
        __amSplit(s, arguments);
        return __amSplitNative.apply(s, arguments);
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
    // Array.from pays for its result slots from the source length or size before the
    // copy, or per item through a metered next for a builtin iterator and a paid one for
    // any other; the legacy wrapper keeps its own charge and runs against the original.
    var __amFrom = __amArrayNative.from;
    var __amOf = __amArrayNative.of;
    var __amStatics = {
        // Unnamed, as the legacy wrapper it stands in for is.
        from: { ''(items) {
            var n = __amPlainCount(items), pairs = 0, src = items, args = arguments;
            // A Map yields a fresh pair per entry, priced as a spread of it is.
            if (n > 0 && __amIsMap(items)) pairs = n;
            if (n < 0 && (src = __amIterFor(items)) === items && (src = __amSource(items, ${SLOT}, false, true)) === items) n = __amDataLength(items);
            if (src !== items) { args = [src]; for (var i = 1; i < arguments.length; i++) args[i] = arguments[i]; }
            __gas(${ARRAY_GAS}); __amSlots(n + pairs);
            var r = __amFrom.apply(this === __amArrayWrapper ? __amArrayNative : this, args);
            if (n >= 0 && __isArray(r) && r.length > n) __amSlots(r.length - n);
            return r;
        } }[''],
        // A strict method, as the native is: named of, length 0, not constructible.
        of: { of() {
            'use strict';
            __gas(${ARRAY_GAS} + ${SLOT} * arguments.length);
            return __amOf.apply(this === __amArrayWrapper ? __amArrayNative : this, arguments);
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

    // groupBy: every item lands in a group array slot, charged from the item count
    // before the walk or per item as a paid source yields it; each group is a fresh
    // array plus a key, charged on return.
    var __amGroupBy = function(holder) {
        var orig = holder.groupBy;
        if (typeof orig !== 'function') return;
        var isMap = holder === Map;
        // A strict method with the native name, length and attributes.
        __defProp(holder, 'groupBy', { value: { groupBy(items, callback) {
            'use strict';
            var count = __amPlainCount(items), args = arguments;
            if (count >= 0) __amSlots(2 * count);
            else if (args.length > 0) items = args[0] = __amSource(items, ${2 * SLOT});
            // Object groups are keyed by the callback's results, so each one that opens an
            // element gap pays for it as it is returned, before the native stores the group.
            if (!isMap && typeof callback === 'function') {
                var hi = -1;
                args = [items, function(value, index) {
                    var key = callback(value, index), x = __amIsObj(key) ? hi + 1025 : __amIndex(key);
                    if (x > hi) { __amSlots(x - hi < 1025 ? x - hi : 1025); hi = x; }
                    return key;
                }];
                for (var i = 2; i < arguments.length; i++) args[i] = arguments[i];
            }
            var r = orig.apply(this, args);
            var groups = isMap ? __amSetSize(r) : (r !== null && typeof r === 'object' ? __okeys(r).length : 0);
            if (groups > 0) __gas(groups * ${BASE + SLOT});
            return r;
        } }.groupBy, writable: true, configurable: true, enumerable: false });
    };
    __amGroupBy(Object);
    __amGroupBy(Map);
    // ----- end allocation meter -----
`;

module.exports = { HELPERS, OBJECT_UNITS };
