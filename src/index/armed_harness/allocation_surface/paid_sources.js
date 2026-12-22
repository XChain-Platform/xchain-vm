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
 * XChain VM: allocation prices of sources a contract supplies
 *
 * A native that drains a contract's iterator, or lists the keys of a contract's
 * object, does all of its work in one call. Helper block of the allocation meter
 * rule (../allocation_meter.js):
 *   - Paid sources. A source whose iteration a contract can shape is handed to
 *     the native behind an iterator that charges each item before the next one is
 *     asked for (__amSource). Iteration no contract has touched keeps its price
 *     from the source's size (__amPlainCount).
 *   - Paid callbacks. A native callback runs no contract code, so a long walk
 *     that calls one pays a gas a step (__amStepped).
 *   - Virtual keys. The index keys of a String object or a typed array exist only
 *     once they are listed, so they are paid before the listing
 *     (__amVirtualKeys), as are the inherited keys a for-in walks.
 *   - Helper lists. The list a syntax helper walks is paid by its length when a
 *     contract calls the helper by hand (__amList).
 ********************************************************************/
// @ts-nocheck
'use strict';

const { ALLOCATION_SLOT_GAS: SLOT } = require('../../../metering/allocation_costs.js');

const KEY_LIST_EDITS = [
    // The depth guard and the JSON.stringify walk list an object's keys, then charge them.
    ['                w = 0;\n                for (var k in v) {',
     '                w = 0; var __amV = __amVirtualKeys(v); if (__amV > 0) __gasFunc(__amV); __amInheritedKeys(v);\n                for (var k in v) {'],
    ['                    }\n                }\n                if (w > 1) __gasFunc(w);\n',
     '                    }\n                }\n                if (__amV > 0 ? w > __amV : w > 1) __gasFunc(w - __amV);\n'],
    ['            else { fr.keys = (propList !== null) ? propList : __rsfOkeys(src); fr.n = fr.keys.length; }\n' +
        '            if (fr.n > 1) __gasFunc(fr.n);  ',
     '            else { var __amV = propList !== null ? 0 : __amVirtualKeys(src); if (__amV > 0) __gasFunc(__amV); fr.keys = (propList !== null) ? propList : __rsfOkeys(src); fr.n = fr.keys.length; if (propList === null) __amKeyStrings(fr.keys); }\n' +
        '            if (__amV > 0 ? fr.n > __amV : fr.n > 1) __gasFunc(fr.n - (__amV | 0));  '],
    ['                if (val != null) {\n                    var ks = __okeys(val);',
     '                if (val != null) {\n                    __amUseVirtual(val); var ks = __okeys(val);'],
];

// The source an object literal with a method spreads. The ToNumber rule edits this line
// too, so armed beside it the call goes into that rule's text (../select.js).
const SPREAD_METER_EDIT = ["    __lockGlobal('__objspreadmeter', function(val) {\n        if (val != null) {",
    "    __lockGlobal('__objspreadmeter', function(val) {\n        if (__amVirtualKeys(val) > 0) { __amPaidKeys(val, 1); return val; } if (val != null) {"];
const TONUMBER_SPREAD_METER = ['return val; } if (val != null) {',
    'return val; } if (__amVirtualKeys(val) > 0) { __amPaidKeys(val, 1); return val; } if (val != null) {'];

const SOURCE_HELPERS = `    // ----- allocation meter: contract-supplied sources -----
    // Gas calls made so far: a step that moved it has paid for itself.
    var __amTicks = 0;
    // The iterator methods and nexts as contracts first see them, set once the price
    // table is installed: array values, Map entries, Set values, String iterator.
    var __amPlainMakers = [], __amHelperNext = null, __amTypedCtors = [];
    // The descriptor a property read finds, without running a getter.
    function __amFind(o, k) {
        for (var p = o; p !== null && p !== undefined; p = __getProto(p)) {
            var d = __getOwnDesc(p, k);
            if (d) return d;
        }
        return undefined;
    }
    // The length a native reads from o when that read runs no contract code, else -1.
    function __amReadLength(o) {
        if (o === null || o === undefined) return 0;
        if (typeof o === 'string' || __isArray(o)) return o.length;
        if (__amIsView && __amIsView(o)) return __amViewLength(o);
        var d = __amFind(o, 'length');
        if (!d) return 0;
        if (!__amCall(__hasOwn, d, 'value') || __amIsObj(d.value)) return -1;
        return typeof d.value === 'symbol' || typeof d.value === 'bigint' ? 0 : __amToLength(d.value);
    }
    // A length contract code answered, its text paid for before it is converted.
    function __amPaidLength(v) {
        if (typeof v === 'string') __gas(v.length);
        return __amToLength(v);
    }
    // Items a native draws from x through iteration no contract has touched, else -1.
    function __amPlainCount(x) {
        if (x === null || x === undefined) return -1;
        var d = __amFind(x, __amIterSym), i = 0;
        if (!d || typeof d.value !== 'function') return -1;
        while (i < 4 && d.value !== __amPlainMakers[i]) i++;
        if (i === 4) return -1;
        var step = __getOwnDesc(__amIterProtos[i], 'next');
        if (!step || step.value !== __amPricedNexts[i]) return -1;
        if (i === 0) return __amReadLength(x);
        if (i === 3) return typeof x === 'string' ? x.length : -1;
        if (!__amIsObj(x)) return -1;
        try { return __amCall(i === 1 ? __amMapSize : __amSetSizeGet, x); } catch (e) { return -1; }
    }
    // An open iterator, each item charged when the native comes back for the next one,
    // so a drain of n items pays n times per. With covered, a step the price table
    // already charges is not charged again.
    function __amSteps(it, per, covered) {
        if (!__amIsObj(it)) return it;
        var next = it.next, n = 0;
        if (typeof next !== 'function') return { next: next };
        if (covered) {
            if (next === __amHelperNext) per = 0;
            for (var i = 0; i < __amPricedNexts.length; i++) if (next === __amPricedNexts[i]) per = 0;
        }
        return {
            next: function() {
                'use strict';
                if (n++ > 0 && per > 0) __gas(per);
                return __amCall(next, it);
            },
            get return() {
                'use strict';
                var stop = it.return;
                return typeof stop !== 'function' ? stop : function() { return __amCall(stop, it); };
            },
        };
    }
    function __amOpen(make, x, per, covered) {
        return function() { 'use strict'; __gas(48); return __amSteps(__amCall(make, x), per, covered); };
    }
    // The source to hand a native in place of x: x itself when it has no iterator
    // method, else a stand-in that inherits from x and pays per item. A getter for the
    // method runs when the native reads it; with listed, one that answers nothing pays
    // for the array-like the native copies instead.
    function __amSource(x, per, covered, listed) {
        if (x === null || x === undefined) return x;
        var d = __amFind(x, __amIterSym), w;
        if (!d) return x;
        if (__amCall(__hasOwn, d, 'value')) {
            if (typeof d.value !== 'function') return x;
            w = { [__amIterSym]: __amOpen(d.value, x, per, covered) };
        } else {
            if (typeof d.get !== 'function') return x;
            w = { get [__amIterSym]() {
                'use strict';
                var make = __amCall(d.get, x);
                if (listed && (make === null || make === undefined)) {
                    var n = __amReadLength(x);
                    if (n < 0) __defProp(w, 'length', { value: n = __amPaidLength(x.length) });
                    __gas(per * n);
                }
                return typeof make === 'function' ? __amOpen(make, x, per, covered) : make;
            } };
        }
        // Sizes only x itself can answer.
        if (typeof x === 'string') __defProp(w, 'length', { value: x.length });
        else if (__amIsView && __amIsView(x) && !__getOwnDesc(x, 'length')) __defProp(w, 'length', { value: __amViewLength(x) });
        if (__amIsObj(x) && !__getOwnDesc(x, 'size'))
            try { __defProp(w, 'size', { value: __amCall(__amIsMap(x) ? __amMapSize : __amSetSizeGet, x) }); } catch (e) {}
        __setProto(w, __amIsObj(x) ? x : __getProto(x));
        return w;
    }
    // A callback for a walk of up to n steps (-1 when only the native can tell). One
    // that makes no gas call of its own pays a gas a step.
    function __amStepped(fn, n) {
        if (typeof fn !== 'function' || (n >= 0 && n <= 256)) return fn;
        return function(a, b, c, d) {
            'use strict';
            var t = __amTicks, k = arguments.length;
            var r = k === 4 ? __amCall(fn, this, a, b, c, d) : (k === 2 ? __amCall(fn, this, a, b) : __amCall(fn, this, a, b, c));
            if (__amTicks === t) __gas(1);
            return r;
        };
    }
    // TypedArray.from: a paid iterator, a paid map callback, and for a constructor that
    // may answer with a view it already had, a gas for each element of an array-like.
    function __amTypedFrom(self, args) {
        if (args.length === 0) return 0;
        var x = args[0], plain = __amPlainCount(x);
        if (args.length > 1) args[1] = __amStepped(args[1], -1);
        if (plain >= 0) return 0;
        args[0] = __amSource(x, ${SLOT}, true);
        if (args[0] !== x || x === null || x === undefined) return 0;
        for (var i = 0; i < __amTypedCtors.length; i++) if (self === __amTypedCtors[i]) return 0;
        var n = __amReadLength(x);
        if (n < 0) {
            n = __amPaidLength(x.length);
            args[0] = { length: n };
            __setProto(args[0], x);
        }
        return n;
    }
    // Index keys that listing o creates: a string's characters, a view's elements.
    function __amVirtualKeys(o) {
        if (typeof o === 'string') return o.length;
        if (o === null || typeof o !== 'object' || __isArray(o)) return 0;
        if (__amIsView && __amIsView(o)) return __amViewLength(o);
        var d = __getOwnDesc(o, 'length');
        if (!d || d.writable || d.configurable || typeof d.value !== 'number') return 0;
        var s = __amStringOf(o);
        return s === null ? 0 : s.length;
    }
    // The own keys of o, per gas each, the virtual ones before they are listed.
    function __amPaidKeys(o, per) {
        if (o === null || o === undefined) return 0;
        var v = __isArray(o) ? o.length : __amVirtualKeys(o);
        if (v > 0) __gas(v * per);
        if (!__amIsObj(o) || __isArray(o)) return v;
        var n = __okeys(o).length;
        if (n > v) __gas((n - v) * per);
        return n;
    }
    // A for-in also walks the enumerable keys o inherits: a gas each, before it starts.
    function __amInheritedKeys(o) {
        for (var p = __getProto(o); p !== null; p = __getProto(p)) {
            var v = __isArray(p) ? p.length : __amVirtualKeys(p);
            if (v > 0) __gasFunc(v);
            else if ((v = __okeys(p).length) > 0) __gasFunc(v);
        }
    }
    // The gas a legacy Object static charges for its result, the target of an assign
    // being the one result with virtual keys.
    function __amResultGas(toLen, r) {
        var v = __isArray(r) ? 0 : __amVirtualKeys(r);
        if (v < 2) { __allocGas(toLen(r)); return; }
        __gas(v);
        var n = toLen(r);
        if (n > v) __gas(n - v);
    }
    // The list a syntax helper walks. The metering transform passes a fresh array of at
    // most a few hundred entries; a longer one is paid by its length, and anything else
    // is copied, each entry paid, so its length is read once. A length given as text
    // stays text, because the helper pays for each conversion it makes.
    function __amList(list) {
        if (__isArray(list)) { if (list.length > 256) __gas(${SLOT} * list.length); return list; }
        if (list === null || list === undefined) return list;
        var given = list.length, n = __amPaidLength(given), out = typeof given === 'string' ? { length: given } : [];
        for (var i = 0; i < n; i++) { __gas(${SLOT}); out[i] = list[i]; }
        return out;
    }
    // ----- end allocation meter sources -----
`;

module.exports = { KEY_LIST_EDITS, SPREAD_METER_EDIT, TONUMBER_SPREAD_METER, SOURCE_HELPERS };
