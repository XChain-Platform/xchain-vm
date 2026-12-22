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
 * XChain VM: allocation meter output builders
 *
 * Builtins whose result is sized by what their inputs reference rather than
 * by how many inputs there are: flat and flatMap copy the elements of nested
 * arrays, Array and TypedArray join, JSON.stringify and replaceAll copy the
 * characters of strings they are handed. The legacy wrappers charge the
 * result after the native has built it, so one call over a thousand
 * references to one large string builds a result far past the isolate heap
 * before any charge lands. Armed, each of them is sized and charged before
 * the native allocates, reading only what the native would read and running
 * any contract code (an element getter, a toString, a callback, a space
 * argument's valueOf) exactly once and in the native order:
 *   - flat walks its source to the coerced depth and charges a slot per
 *     element it will copy; where a getter, a length or depth conversion or a
 *     species constructor could change what is copied, it flattens here
 *     instead, in the native order, and charges each slot before storing it;
 *   - flatMap charges each array its callback returns, by length, before the
 *     native copies it;
 *   - join converts every element once into a private array of strings, then
 *     charges their characters and the separators before the native joins
 *     them; TypedArray join charges the separators before it runs; Array concat
 *     counts the slots it spreads into first (allocation_meter_helpers.js);
 *   - JSON.stringify charges the length of the text it will write, from the
 *     resolved value tree and the indent;
 *   - replace, replaceAll and String concat (allocation_meter_replace.js).
 ********************************************************************/
// @ts-nocheck
'use strict';

const { ALLOCATION_SLOT_GAS: SLOT } = require('../../metering/allocation_costs.js');
const { STRING_HELPERS, STRING_CONCAT_EDIT, ONIM_STRING_CONCAT } = require('./allocation_meter_replace.js');

// Each edit captures the native the legacy wrapper delegates to, so the legacy
// charge and depth guard still run first and this charge sits under them.
const OUTPUT_EDITS = [
    ['    var __aflat = Array.prototype.flat;', '    var __aflat = __amFlatSlots(Array.prototype.flat);'],
    ['    var __ajoin = Array.prototype.join;', '    var __ajoin = __amJoinParts(Array.prototype.join);'],
    ['            var __tajoin = __TAProto.join;', '            var __tajoin = __amTaJoinParts(__TAProto.join);'],
    ['        var __jstr = JSON.stringify;', '        var __jstr = __amStringifyNative(JSON.stringify);'],
];

const FLAT_HELPERS = `    // ----- allocation meter: flattened and joined output -----
    var __amLookupGetter = __getOwnDesc(Object.prototype, '__lookupGetter__').value;
    var __amSpecies = Symbol.species, __amReplaceSym = Symbol.replace, __amSpreadSym = Symbol.isConcatSpreadable;
    var __amSpeciesGet = __getOwnDesc(__amArrayNative, __amSpecies).get;
    var __amApply = __amFnProto.call.bind(__amFnProto.apply);
    var __amConcat = __sconcat;
    var __amTypeError = TypeError;
    var __amNumValueOf = Number.prototype.valueOf;
    var __amGasDue = 0;
    // Gas is gathered and paid in batches, so a long walk pays as it goes.
    function __amDue(n) { __amGasDue += n; if (__amGasDue >= 4096) __amPay(); }
    function __amPay() { var n = __amGasDue; __amGasDue = 0; if (n > 0) __gas(n); }
    function __amText(v) { return typeof v === 'string' ? v : __amCall(__amConcat, '', v); }
    function __amToLength(v) {
        var n = +v;
        if (!(n > 0)) return 0;
        return n < 9007199254740991 ? n - n % 1 : 9007199254740991;
    }
    function __amToDepth(d) {
        if (d === undefined) return 1;
        var n = +d;
        if (!(n > 0)) return 0;
        return n === Infinity ? n : n - n % 1;
    }
    // 1 with the value in __amEl, 0 for a hole, -1 when a getter would run.
    var __amEl;
    function __amQuietEl(o, k) {
        if (!(k in o)) return 0;
        if (__amCall(__amLookupGetter, o, k) !== undefined) return -1;
        __amEl = o[k];
        return 1;
    }
    // The receiver length when reading it runs no contract code, else -1.
    function __amQuietLen(o) {
        if (__isArray(o)) return o.length;
        if (__amCall(__amLookupGetter, o, 'length') !== undefined) return -1;
        var v = o.length;
        return __amIsObj(v) ? -1 : __amToLength(v);
    }
    // Elements flat will copy, or -1 when an element getter would run. Each visit
    // pays 1 gas and each copied slot the slot price, both as the walk goes.
    function __amFlatCount(o, len, depth) {
        var srcs = __amNullArray(), ks = __amNullArray(), ls = __amNullArray(), ds = __amNullArray();
        var top = 0, n = 0, high = 0;
        srcs[0] = o; ks[0] = 0; ls[0] = len; ds[0] = depth;
        while (top >= 0) {
            if (ks[top] >= ls[top]) { top--; continue; }
            var src = srcs[top], k = ks[top]++, r = ds[top];
            __amDue(1);
            var st = __amQuietEl(src, k);
            if (st === 0) continue;
            // A getter anywhere runs inside the native after this count and may replace
            // elements still to be read, so any getter sends the call down the copy path.
            if (st < 0) return -1;
            if (st > 0 && r > 0 && __isArray(__amEl)) {
                if (++top > high) { high = top; __amDue(${4 * SLOT}); }
                srcs[top] = __amEl; ks[top] = 0; ls[top] = __amEl.length; ds[top] = r - 1;
                continue;
            }
            n++; __amDue(${SLOT});
        }
        __amPay();
        return n;
    }
    // True when making flat's result runs no contract code: the receiver is not an
    // array, or its constructor is the native Array with the native species.
    function __amQuietSpecies(o) {
        if (!__isArray(o)) return true;
        if (__amCall(__amLookupGetter, o, 'constructor') !== undefined) return false;
        var c = o.constructor;
        if (c === undefined) return true;
        if (c !== __amArrayNative && c !== __amArrayWrapper) return false;
        return __amCall(__amLookupGetter, c, __amSpecies) === __amSpeciesGet;
    }
    function __amIsCtor(f) {
        if (typeof f !== 'function') return false;
        try { (class extends f {}); return true; } catch (e) { return false; }
    }
    // ArraySpeciesCreate(o, 0), in the native order: the constructor and its species
    // are read once, after the length and depth and before any element.
    function __amSpeciesCreate(o) {
        if (!__isArray(o)) return [];
        var c = o.constructor;
        if (__amIsObj(c)) { c = c[__amSpecies]; if (c === null) c = undefined; }
        if (c === undefined || c === __amArrayNative || c === __amArrayWrapper) return [];
        if (!__amIsCtor(c)) throw new __amTypeError('object.constructor[Symbol.species] is not a constructor');
        return new c(0);
    }
    // FlattenIntoArray in harness code: every element is read once in the native
    // order, so each getter runs once, and each slot is charged before it is stored.
    function __amFlatCopy(o, len, depth) {
        var a = __amSpeciesCreate(o);
        var srcs = __amNullArray(), ks = __amNullArray(), ls = __amNullArray(), ds = __amNullArray();
        var top = 0, t = 0, high = 0;
        srcs[0] = o; ks[0] = 0; ls[0] = len; ds[0] = depth;
        while (top >= 0) {
            if (ks[top] >= ls[top]) { top--; continue; }
            var src = srcs[top], k = ks[top]++, r = ds[top];
            __amDue(1);
            if (!(k in src)) continue;
            var v = src[k];
            if (r > 0 && __isArray(v)) {
                if (++top > high) { high = top; __amDue(${4 * SLOT}); }
                srcs[top] = v; ks[top] = 0; ls[top] = v.length; ds[top] = r - 1;
                continue;
            }
            __amDue(${SLOT}); __amPay();
            __defProp(a, t++, { value: v, writable: true, enumerable: true, configurable: true });
        }
        __amPay();
        return a;
    }
    function __amFlatSlots(native) {
        return function() {
            var o = this;
            __gas(40);
            if (o == null || (!__amIsObj(o) && typeof o !== 'string')) return native.apply(o, arguments);
            if (typeof o === 'string') {
                var sd = __amToDepth(arguments[0]);
                __amSlots(o.length);
                return native.call(o, sd);
            }
            // A length getter or a depth with a valueOf runs contract code that may
            // change the source, so the length is read first, as the native reads it.
            var len = __amQuietLen(o);
            if (len < 0 || __amIsObj(arguments[0])) {
                if (len < 0) len = __amToLength(o.length);
                return __amFlatCopy(o, len, __amToDepth(arguments[0]));
            }
            var depth = __amToDepth(arguments[0]);
            // A species constructor runs before the native reads any element and may
            // replace them, so flattening is done here, after it, in that order.
            if (!__amQuietSpecies(o) || __amFlatCount(o, len, depth) < 0) return __amFlatCopy(o, len, depth);
            return native.call(o, depth);
        };
    }
    // flatMap: the callback's result is copied whole when it is an array, so its
    // length is charged as it returns, before the native copies it.
    function __amFlatMapCb(args) {
        var cb = args[0];
        if (typeof cb !== 'function') return;
        args[0] = function() {
            'use strict';
            var r = __amApply(cb, this, arguments);
            __amSlots(__isArray(r) ? r.length : 1);
            return r;
        };
    }
`;

const JOIN_HELPERS = `    // Receivers being joined, for the cycle rule the native applies: a receiver
    // reached again while it is being joined renders as the empty string.
    var __amJoining = __amNullArray(), __amJoinTop = 0;
    function __amJoinParts(native) {
        return function(sep) {
            var o = this;
            if (typeof o === 'string') {
                var ss = sep === undefined ? ',' : __amText(sep);
                if (o.length > 1) __gas(o.length + (o.length - 1) * ss.length);
                return native.call(o, ss);
            }
            if (!__amIsObj(o)) return native.apply(o, arguments);
            var len = __amToLength(o.length);
            if (len > 4294967295) throw new __amTypeError('Invalid array length');
            var s = sep === undefined ? ',' : __amText(sep);
            if (len === 0) return '';
            for (var i = 0; i < __amJoinTop; i++) if (__amJoining[i] === o) return '';
            // Each element read and converted once, in order, with its slot, characters
            // and separator charged before the native builds the joined string. Done in
            // this frame, with a template conversion (ToString), so a nested array
            // costs as few stack frames per level as it can.
            __amJoining[__amJoinTop++] = o;
            var parts = __amNullArray(), sl = s.length;
            try {
                for (var k = 0; k < len; k++) {
                    var v = o[k];
                    var p = v === undefined || v === null ? '' : (typeof v === 'string' ? v : \`\${v}\`);
                    __amDue(${SLOT} + p.length + (k > 0 ? sl : 0));
                    parts[k] = p;
                }
                __amPay();
            } finally { __amJoining[--__amJoinTop] = undefined; }
            return native.call(parts, s);
        };
    }
    // TypedArray join: elements are numbers, so the separators and one character
    // per element are charged before it runs; the separator is converted here once.
    function __amTaJoinParts(native) {
        return function(sep) {
            var n;
            try { n = __amCall(__amViewLen.get, this); } catch (e) { return native.apply(this, arguments); }
            var s = sep === undefined ? ',' : __amText(sep);
            if (n > 0) __gas(n + (n - 1) * s.length);
            return native.call(this, s);
        };
    }
`;

const TEXT_HELPERS = `    // The characters JSON writes for a string: quotes, two for a short escape, six
    // for a control character or a lone surrogate.
    function __amJsonStr(s) {
        __amDue(s.length + 2);
        var extra = 0;
        for (var i = 0; i < s.length; i++) {
            var c = __amCall(__amCharCodeAt, s, i);
            if (c === 34 || c === 92 || c === 8 || c === 9 || c === 10 || c === 12 || c === 13) extra++;
            else if (c < 32) extra += 5;
            else if (c >= 0xD800 && c <= 0xDBFF) {
                var d = __amCall(__amCharCodeAt, s, i + 1);
                if (d >= 0xDC00 && d <= 0xDFFF) i++; else extra += 5;
            }
            // A low surrogate reached here was not taken by a high one before it.
            else if (c >= 0xDC00 && c <= 0xDFFF) extra += 5;
        }
        __amDue(extra);
    }
    function __amJsonLeaf(v) {
        if (typeof v === 'string') { __amJsonStr(v); return; }
        if (typeof v === 'number') { __amDue(v === v && v !== Infinity && v !== -Infinity ? ('' + v).length : 4); return; }
        __amDue(v === false ? 5 : 4);
    }
    // The text JSON.stringify writes for the resolved value tree: every value read
    // is an own data property of a plain node, so the walk runs no contract code.
    function __amJsonSize(root, list, gap) {
        var vs = __amNullArray(), ds = __amNullArray(), top = 1;
        vs[0] = root; ds[0] = 0;
        while (top > 0) {
            top--;
            var v = vs[top], d = ds[top];
            vs[top] = undefined;
            if (v === null || typeof v !== 'object') { __amJsonLeaf(v); continue; }
            var arr = __isArray(v), keys = arr ? null : (list !== null ? list : __okeys(v));
            var n = arr ? v.length : keys.length;
            // Brackets, commas, and with an indent a line break and indent per member
            // and before the closing bracket.
            if (n > 0) __amDue(1 + n + (gap > 0 ? n * (1 + gap * (d + 1)) + 1 + gap * d : 0)); else __amDue(2);
            for (var i = n - 1; i >= 0; i--) {
                var k = arr ? i : keys[i];
                if (!arr) { __amJsonStr(__amText(k)); __amDue(gap > 0 ? 2 : 1); }
                var c = __hasOwn.call(v, k) ? v[k] : undefined;
                if (c === undefined || typeof c === 'function' || typeof c === 'symbol') { __amDue(4); continue; }
                vs[top] = c; ds[top] = d + 1; top++;
            }
        }
        __amPay();
    }
    // The indent JSON.stringify uses, converted once as the native converts it, with
    // the output length charged before the native writes it. Returns the space
    // argument to hand on.
    function __amStringify(copy, list, space) {
        if (__amIsObj(space)) {
            try { __amCall(__amNumValueOf, space); space = +space; }
            catch (e) { try { __amCall(__amStrValueOf, space); space = __amText(space); } catch (e2) {} }
        }
        var gap = typeof space === 'number' ? (space >= 1 ? (space < 10 ? space - space % 1 : 10) : 0)
            : (typeof space === 'string' ? (space.length < 10 ? space.length : 10) : 0);
        if (copy !== undefined && typeof copy !== 'function' && typeof copy !== 'symbol') __amJsonSize(copy, list, gap);
        return space;
    }
    // The native JSON.stringify as the wrappers capture it. On the value-hook path
    // the wrapper hands it the resolved tree and the key list, so the output is
    // sized and charged here first; the other path still calls it with contract
    // values and is left to the legacy charge.
    function __amStringifyNative(native) {
        return function(value, list, space) {
            if (!__jsonHookGuardOn) return native.apply(this, arguments);
            return native.call(this, value, list, __amStringify(value, list === undefined ? null : list, space));
        };
    }
`;

// replace, replaceAll and String concat (allocation_meter_replace.js).
const OUTPUT_HELPERS = FLAT_HELPERS + JOIN_HELPERS + TEXT_HELPERS + STRING_HELPERS;

module.exports = { OUTPUT_EDITS, OUTPUT_HELPERS, STRING_CONCAT_EDIT, ONIM_STRING_CONCAT };
