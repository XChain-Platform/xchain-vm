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
 * XChain VM: Array methods built from contract values
 *
 * Each Array method that copies, and each that changes a receiver that is not an array,
 * is written here over the readers of plain_makers.js: the receiver's length is read
 * once, every slot is paid before it is stored, and what a species constructor returns
 * pays for its own gaps. The legacy meters keep their wrappers and charges and capture
 * these as the function they stand over (__amMethodMaker).
 * Methods that change an array in place still run natively on it, unless it inherits from a
 * typed array. An array's length is its own data property, so no contract code can answer
 * for it, and the call can add at most the slots of its arguments, which are paid here.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { ALLOCATION_SLOT_GAS: SLOT, CONSTRUCT_GAS } = require('../../../metering/allocation_costs.js');
const { ARRAY_GAS } = require('./plain_makers.js');

const COPY_METHODS = `    // ----- allocation meter: array methods -----
    var __amRawSort;
    // A relative index argument within a length.
    function __amRel(v, len) {
        var n = __amNum(v);
        if (n !== n) return 0;
        if (n === Infinity || n === -Infinity) return n > 0 ? len : 0;
        n -= n % 1;
        return n < 0 ? (n + len > 0 ? n + len : 0) : (n < len ? n : len);
    }
    // ArraySpeciesCreate: what a contract's species constructor returns, or null for a
    // plain array.
    function __amSpeciesCreate(o, n) {
        if (!__isArray(o)) return null;
        var c = o.constructor;
        if (__amIsObj(c)) { c = c[__amSpecies]; if (c === null) c = undefined; }
        if (c === undefined || c === __amArrayNative || c === __amArrayWrapper) return null;
        if (!__amIsCtor(c)) throw new __amTypeError('object.constructor[Symbol.species] is not a constructor');
        __gas(${CONSTRUCT_GAS});
        return new c(n);
    }
    // Copies the elements present in [from, to) of o to r, starting at index at.
    function __amCopyRange(o, from, to, r, at, guest) {
        for (; from < to; from++, at++) if (from in o) __amAdd(r, at, o[from], guest);
        return at;
    }
    function __amSliced(o, a) {
        var len = __amLen(o), k = __amRel(a[0], len), e = a[1] === undefined ? len : __amRel(a[1], len), n = e > k ? e - k : 0;
        __amSlots(n);
        var s = __amSpeciesCreate(o, n), r = s || [];
        return __amEnd(r, __amCopyRange(o, k, e, r, 0, s !== null), s !== null);
    }
    function __amConcatenated(o, a) {
        var s = __amSpeciesCreate(o, 0), r = s || [], n = 0;
        for (var i = -1; i < a.length; i++) {
            var e = i < 0 ? o : a[i], flag = __amIsObj(e) ? e[__amSpreadSym] : false;
            if (flag === undefined ? !__isArray(e) : !flag) { __amSlots(1); __amAdd(r, n++, e, s !== null); continue; }
            var len = __amLen(e);
            if (n + len > 9007199254740991) throw new __amTypeError('Invalid array length');
            __amSlots(len);
            n = __amCopyRange(e, 0, len, r, n, s !== null);
        }
        return __amEnd(r, n, s !== null);
    }
    // Throws as the native does for a callback that is not a function.
    function __amCallback(native, f) { if (typeof f !== 'function') __amCall(native, [], __amIsObj(f) ? {} : f); }
    // map, filter and flatMap: a slot for each result as it is stored.
    function __amMapped(native, name, o, a) {
        var len = __amLen(o), f = a[0], n = 0;
        __amCallback(native, f);
        if (name === 'map') __amSlots(len);
        var s = __amSpeciesCreate(o, name === 'map' ? len : 0), r = s || [], guest = s !== null;
        for (var k = 0; k < len; k++) {
            __amDue(1);
            if (!(k in o)) continue;
            var v = o[k], got = __amCall(f, a[1], v, k, o);
            if (name === 'map') { __amAdd(r, k, got, guest); continue; }
            if (name === 'filter') { if (got) { __amDue(${SLOT}); __amAdd(r, n++, v, guest); } continue; }
            if (!__isArray(got)) { __amDue(${SLOT}); __amAdd(r, n++, got, guest); continue; }
            for (var j = 0, m = got.length; j < m; j++) { __amDue(${SLOT + 1}); if (j in got) __amAdd(r, n++, got[j], guest); }
        }
        __amPay();
        if (name === 'map' && !guest) r.length = len;
        return r;
    }
    // The copies that read holes and always answer with a plain array.
    function __amCopied(native, name, o, a) {
        var len = 0, r = [], n = 0, k;
        if (name === 'toSorted' && a[0] !== undefined) __amCallback(native, a[0]);
        len = __amLen(o);
        if (len > 4294967295) throw new __amRangeError('Invalid array length');
        if (name === 'toSpliced') {
            var s = __amRel(a[0], len), cut = a.length === 0 ? 0 : (a.length === 1 ? len - s : __amRel(__amNotBelowZero(a[1]), len - s));
            __amSlots(len - cut + (a.length > 2 ? a.length - 2 : 0));
            for (k = 0; k < s; k++) __amDefine(r, n++, o[k]);
            for (k = 2; k < a.length; k++) __amDefine(r, n++, a[k]);
            for (k = s + cut; k < len; k++) __amDefine(r, n++, o[k]);
            return r;
        }
        if (name === 'with') {
            var given = __amNum(a[0]), at = given;
            at = at !== at ? 0 : at - (at % 1 || 0);
            if (at < 0) at += len;
            if (!(at >= 0 && at < len)) return __amCall(native, [], given);
        }
        __amSlots(len);
        for (k = 0; k < len; k++) __amDefine(r, k, name === 'toReversed' ? o[len - 1 - k] : (name === 'with' && k === at ? a[1] : o[k]));
        return name === 'toSorted' ? __amCall(__amRawSort, r, __amOrder(r, a[0])) : r;
    }
`;

const CHANGE_METHODS = `    // One store into a contract's object, its gap paid first.
    function __amSetAt(o, k, v) { __amIndexGrow(o, k); o[k] = __amStored(o, k, v); }
    // Moves n elements of o from one index to another, last one first when back is set.
    function __amMove(o, from, to, n, back) {
        for (var i = 0; i < n; i++) {
            var j = back ? n - 1 - i : i;
            __amDue(1);
            if (from + j in o) __amSetAt(o, to + j, o[from + j]); else delete o[to + j];
        }
        __amPay();
    }
    function __amSpliced(o, a) {
        var len = __amLen(o), s = __amRel(a[0], len), ins = a.length > 2 ? a.length - 2 : 0;
        var cut = a.length === 0 ? 0 : (a.length === 1 ? len - s : __amRel(__amNotBelowZero(a[1]), len - s));
        if (len + ins - cut > 9007199254740991) throw new __amTypeError('Invalid array length');
        __amSlots(cut + ins);
        var t = __amSpeciesCreate(o, cut), r = t || [], i;
        __amCopyRange(o, s, s + cut, r, 0, t !== null);
        __amEnd(r, cut, t !== null);
        if (ins !== cut) __amMove(o, s + cut, s + ins, len - cut - s, ins > cut);
        if (!__isArray(o)) for (i = len; i > len - cut + ins; i--) { __amDue(1); delete o[i - 1]; }
        for (i = 0; i < ins; i++) __amSetAt(o, s + i, a[i + 2]);
        __amPay();
        // A getter can have cut the array short, so setting its length grows it again.
        if (__isArray(o) && o.length < len) __amLengthGrow(o, len - cut + ins);
        o.length = len - cut + ins;
        return r;
    }
    function __amNotBelowZero(v) { var n = __amNum(v); return n > 0 ? n : 0; }
    // A method that changes its receiver, on an object that is not an array.
    function __amChanged(name, o, a) {
        var len = __amLen(o), n = a.length, i, v, to, end;
        if ((name === 'push' || name === 'unshift') && len + n > 9007199254740991) throw new __amTypeError('Invalid array length');
        if (name === 'push') { for (i = 0; i < n; i++) __amSetAt(o, len + i, a[i]); o.length = len + n; return len + n; }
        if (name === 'unshift') {
            if (n > 0) { __amMove(o, 0, n, len, true); for (i = 0; i < n; i++) __amSetAt(o, i, a[i]); }
            o.length = len + n;
            return len + n;
        }
        if (name === 'pop') {
            if (len === 0) { o.length = 0; return undefined; }
            v = o[len - 1]; delete o[len - 1]; o.length = len - 1;
            return v;
        }
        if (name === 'shift') {
            if (len === 0) { o.length = 0; return undefined; }
            v = o[0]; __amMove(o, 1, 0, len - 1, false); delete o[len - 1]; o.length = len - 1;
            return v;
        }
        if (name === 'fill') {
            i = __amRel(a[1], len); end = a[2] === undefined ? len : __amRel(a[2], len);
            for (; i < end; i++) { __amDue(1); __amSetAt(o, i, a[0]); }
        } else if (name === 'copyWithin') {
            to = __amRel(a[0], len); i = __amRel(a[1], len); end = a[2] === undefined ? len : __amRel(a[2], len);
            n = end - i < len - to ? end - i : len - to;
            if (n > 0) __amMove(o, i, to, n, i < to && to < i + n);
        } else if (name === 'reverse') __amTurned(o, len);
        else __amSortedInto(o, len, a[0]);
        __amPay();
        return o;
    }
    function __amTurned(o, len) {
        for (var lo = 0, hi = len - 1; lo < hi; lo++, hi--) {
            __amDue(2);
            var a = lo in o, x = a ? o[lo] : undefined, b = hi in o, y = b ? o[hi] : undefined;
            if (b) __amSetAt(o, lo, y); else if (a) delete o[lo];
            if (a) __amSetAt(o, hi, x); else if (b) delete o[hi];
        }
    }
    function __amSortedInto(o, len, compare) {
        var list = __amNullArray(), i;
        for (i = 0; i < len; i++) { __amDue(1); if (i in o) { __amDue(${SLOT}); list[list.length] = o[i]; } }
        __amPay();
        __amCall(__amRawSort, list, __amOrder(list, compare));
        for (i = 0; i < list.length; i++) __amSetAt(o, i, list[i]);
        for (; i < len; i++) { __amDue(1); if (i in o) delete o[i]; }
    }
    // An index argument that is an object runs contract code inside fill or copyWithin, after
    // the length was paid; harness code then makes each store and pays for its gap.
    function __amIndexCode(name, a) {
        return name === 'fill' ? __amIsObj(a[1]) || __amIsObj(a[2]) : name === 'copyWithin' && (__amIsObj(a[0]) || __amIsObj(a[1]) || __amIsObj(a[2]));
    }
    // Whether an array inherits from a typed array, which converts what a native stores in a
    // gap of the array or past its end; harness code then makes each store.
    function __amOverTyped(o) {
        for (var p = __getProto(o); p !== null; p = __getProto(p)) if (__amIsTyped(p)) return true;
        return false;
    }
    // The slots a native can add to, or sort beside, the array it changes in place.
    function __amInPlaceSlots(name, o, a) {
        if (name === 'push' || name === 'unshift') __amSlots(a.length);
        else if (name === 'fill' || name === 'sort') __amSlots(o.length);
    }
    // The function a legacy meter wraps in place of an Array method, or null for a method
    // that makes nothing. Called while the harness installs.
    function __amMethodMaker(name, native) {
        if (name === 'push' || name === 'unshift' || name === 'shift' || name === 'fill' || name === 'copyWithin' || name === 'reverse' || name === 'sort')
            return function() {
                var list = __isArray(this);
                if (list) __amInPlaceSlots(name, this, arguments);
                if (!list || __amOverTyped(this)) {
                    if (name === 'sort' && arguments[0] !== undefined) __amCallback(native, arguments[0]);
                    return __amChanged(name, __amThis(native, this), arguments);
                }
                if (name === 'sort' && __amOrder(this, arguments[0]) !== arguments[0]) return __amCall(native, this, __amTextOrder);
                if (__amIndexCode(name, arguments)) return __amChanged(name, this, arguments);
                if (name === 'fill' || name === 'copyWithin') __amNumbers(arguments, name === 'fill' ? 6 : 7);
                return native.apply(this, arguments);
            };
        if (name === 'slice') return function() { return __amSliced(__amThis(native, this), arguments); };
        if (name === 'splice') return function() { return __amSpliced(__amThis(native, this), arguments); };
        if (name === 'concat') return function() { return __amConcatenated(__amThis(native, this), arguments); };
        if (name === 'map' || name === 'filter' || name === 'flatMap')
            return function() { __gas(${ARRAY_GAS}); return __amMapped(native, name, __amThis(native, this), arguments); };
        if (name === 'toReversed' || name === 'toSorted' || name === 'toSpliced' || name === 'with')
            return function() { return __amCopied(native, name, __amThis(native, this), arguments); };
        return null;
    }
    // Puts the maker of an Array method, or the slot charge of a typed array copy, under
    // the legacy meter about to wrap it. A typed array's length is an internal slot.
    // A String method whose arguments are numbers, and for a pad a filler text: the
    // receiver and each argument are converted once, in the native order.
    function __amTextFirst(name) {
        var d = __getOwnDesc(String.prototype, name), native = d && d.value, pad = name === 'padStart' || name === 'padEnd';
        if (typeof native !== 'function') return;
        d.value = { text() {
            'use strict';
            if (this === null || this === undefined) return __amCall(native, this);
            var s = __amText(this), a = arguments[0], b = arguments[1];
            if (__amIsObj(a) || typeof a === 'string') a = __amNum(a);
            if (pad && !(a > s.length)) return s;
            if (__amIsObj(b) || (!pad && typeof b === 'string')) b = pad ? __amText(b) : __amNum(b);
            return __amCall(native, s, a, b);
        } }.text;
        __defProp(d.value, 'length', __getOwnDesc(native, 'length'));
        __defProp(d.value, 'name', __getOwnDesc(native, 'name'));
        __defProp(String.prototype, name, d);
    }
    function __amSlotFirst(obj, name) {
        var native = obj[name], made;
        if (typeof native !== 'function') return;
        if (__amRawSort === undefined) __amRawSort = Array.prototype.sort;
        if (obj === Array.prototype) made = __amMethodMaker(name, native);
        else if (name === 'slice' || name === 'toReversed' || name === 'with' || name === 'sort' || name === 'toSorted' || name === 'filter') {
            // A sort or a filter holds a work list of the elements while contract code runs.
            var each = name === 'slice' || name === 'toReversed' || name === 'with' ? 1 : 2;
            made = function() { __amSlots(each * __amViewLength(this)); return native.apply(this, arguments); };
        }
        if (!made) return;
        __defProp(obj, name, { value: made, writable: true, configurable: true, enumerable: false });
    }
    // ----- end allocation meter array methods -----
`;

const ARRAY_HELPERS = COPY_METHODS + CHANGE_METHODS;

module.exports = { ARRAY_HELPERS };
