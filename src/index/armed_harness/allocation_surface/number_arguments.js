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
 * XChain VM: arguments a native converts to a number
 *
 * Helper block of the allocation meter rule (../allocation_meter.js). A position, a
 * count or an element given as text is read to its end to make a number of it, so it pays
 * what the ToNumber meter charges an operand (../tonumber_size_meter.js), and only where
 * that meter is armed too:
 *   - a native is handed the argument behind that meter's own shim, so the conversion
 *     keeps its place in the native's order, runs once, pays where it runs, and pays
 *     nothing where the native never comes to it;
 *   - harness code that stands in for a native converts with __amNum;
 *   - a value a typed array converts goes in behind the same shim: an element defined on one
 *     (__amElement), and a store on one or on an object that inherits from one (__amStored).
 * NUMBER_ARGUMENTS names the natives the shared wrapper (wrapper.js) does this for. The
 * others convert in harness code or in a wrapper of the ToNumber meter.
 ********************************************************************/
// @ts-nocheck
'use strict';

const FIRST = 1, SECOND = 2, THIRD = 4;
// Every argument; what the callback given first answers; a first argument the native names
// in its error; a method built here (__amLikeFirst), which the wrapper only shapes; and a
// receiver whose length each step of the iterator reads.
const EVERY = 8, ANSWER = 16, WORDED = 32, BUILT = 64, STEPPED = 128;

const on = (flags, holder, names) => names.split(' ').map((n) => [holder + '.' + n, flags]);
const S = 'String.prototype', T = 'TypedArray.prototype', A = 'globalThis.Array.prototype', D = 'globalThis.DataView.prototype';
const WIDTHS = 'Int8 Uint8 Int16 Uint16 Int32 Uint32'.split(' ');

const NUMBER_ARGUMENTS = new Map([
    ...on(FIRST, S, 'at charAt charCodeAt codePointAt'),
    ...on(SECOND, S, 'indexOf lastIndexOf includes startsWith endsWith'),
    ...on(EVERY, 'globalThis.String', 'fromCharCode fromCodePoint'),
    ...on(FIRST, 'Number.prototype', 'toString toFixed toExponential toPrecision'),
    ...on(SECOND, 'globalThis', 'parseInt'),
    ...on(WORDED, 'Iterator.prototype', 'take'),
    ...on(BUILT, A, 'at pop find findIndex findLast findLastIndex'),
    ...on(SECOND, A, 'indexOf lastIndexOf includes'),
    ...on(ANSWER, A, 'sort toSorted'),
    ...on(STEPPED, A, 'keys entries'),
    ['arguments[Symbol.iterator]', STEPPED],
    ...on(FIRST, T, 'at'),
    ...on(SECOND, T, 'indexOf lastIndexOf includes'),
    ...on(FIRST | SECOND, T, 'slice subarray with'),
    ...on(FIRST | SECOND | THIRD, T, 'fill copyWithin'),
    ...on(ANSWER, T, 'map sort toSorted'),
    ...on(EVERY, 'TypedArray', 'of'),
    ...on(FIRST | SECOND, 'globalThis.ArrayBuffer.prototype', 'slice'),
    ...on(FIRST, D, WIDTHS.map((w) => 'get' + w).join(' ')),
    ...on(FIRST | SECOND, D, WIDTHS.map((w) => 'set' + w).join(' ')),
]);

const NUMBER_HELPERS = `    // ----- allocation meter: arguments converted to a number -----
    var __amInput = typeof __tnInput === 'function' ? __tnInput : undefined;
    var __amShim = typeof __tnDefer === 'function' ? __tnDefer : undefined;
    var __amToPrimitive = Symbol.toPrimitive;
    // The number a value converts to, its text paid.
    function __amNum(v) { return typeof v === 'number' || __amInput === undefined ? +v : +__amInput(v); }
    // A value for a native to convert, its text paid when it does.
    function __amDefer(v) { return typeof v === 'number' || __amShim === undefined ? v : __amShim(v); }
    // Bit i of flags is argument i.
    function __amNumbers(args, flags) {
        for (var i = 0; i < args.length && (i < 3 || flags === ${EVERY}); i++)
            if (flags === ${EVERY} || flags & (1 << i)) args[i] = __amDefer(args[i]);
    }
    // The same for an argument the native names in the error it throws. Text is paid here and
    // handed on as it is; an array goes in behind one, which reads the same in the error.
    function __amWorded(v) {
        if (typeof v === 'string' && __amInput !== undefined) return __amInput(v);
        if (!__isArray(v) || __amInput === undefined) return __amDefer(v);
        var shim = [];
        __defProp(shim, __amToPrimitive, { value: function() { return __amInput(v); } });
        return shim;
    }
    // A callback whose answer the native converts, called with what the native gives it.
    function __amAnswer(fn) {
        if (typeof fn !== 'function') return fn;
        return function(a, b, c) {
            'use strict';
            return __amDefer(arguments.length === 2 ? __amCall(fn, this, a, b) : __amCall(fn, this, a, b, c));
        };
    }
    // What a harness list holds for a native to convert. Converting text runs no contract
    // code, so it is done here; an object waits for its turn in the native's order.
    function __amItems(list) {
        for (var i = 0; i < list.length; i++)
            if (typeof list[i] !== 'number') list[i] = typeof list[i] === 'string' ? __amNum(list[i]) : __amDefer(list[i]);
        return list;
    }
    function __amIsTyped(o) {
        if (!__amIsObj(o) || __isArray(o) || !__amIsView(o)) return false;
        try { __amCall(__amViewLen.get, o); return true; } catch (e) { return false; }
    }
    // Whether a store under this key goes to an element of a typed array, in range or not:
    // the key is the text of a number. The longest such text has 24 characters.
    function __amIsNumberKey(k) {
        if (typeof k === 'number') return true;
        if (typeof k === 'bigint') k = '' + k;
        return typeof k === 'string' && k.length < 25 && (k === '-0' || '' + +k === k);
    }
    // The value to define under a key that is already converted.
    function __amElement(o, k, v) {
        return (typeof v === 'string' || __amIsObj(v)) && __amIsTyped(o) && __amIsNumberKey(k) ? __amDefer(v) : v;
    }
    // Whether a store under a number's text converts its value: o is a typed array, or the
    // first thing on its prototype chain to answer for the key is one that has no such index,
    // which drops the number. An index it has is stored on o, unconverted.
    function __amConverts(o, k) {
        if (__amIsTyped(o)) return true;
        for (var p = o; p !== null && p !== undefined; p = __getProto(p)) {
            if (__getOwnDesc(p, k) !== undefined) return false;
            if (__amIsTyped(p)) return true;
        }
        return false;
    }
    // The value to store under a key that is already converted.
    function __amStored(o, k, v) {
        return (typeof v === 'string' || __amIsObj(v)) && __amIsNumberKey(k) && __amConverts(o, k) ? __amDefer(v) : v;
    }
    // TypedArray set from anything but a view: the offset, then each element read and
    // stored in turn. The native gets the calls it refuses.
    function __amViewSetter(native) {
        return function(source, offset) {
            if (!__amIsTyped(this) || !__amIsObj(source) || __amIsTyped(source)) {
                __amNumbers(arguments, ${SECOND});
                return native.apply(this, arguments);
            }
            var at = offset === undefined ? 0 : __amNum(offset);
            at = at !== at ? 0 : at - (at % 1 || 0);
            if (at < 0) return __amCall(native, this, [], at);
            var len = __amLen(source);
            if (at + len > __amViewLength(this)) return __amCall(native, this, [], Infinity);
            for (var i = 0; i < len; i++) this[at + i] = __amDefer(source[i]);
        };
    }
    // Array at, pop and the finders, built here for an object that is not an array, whose
    // length is read and paid once.
    function __amLikeFirst() {
        var names = ['at', 'pop', 'find', 'findIndex', 'findLast', 'findLastIndex'];
        for (var i = 0; i < names.length; i++) {
            var d = __getOwnDesc(__amArrProto, names[i]);
            if (!d) continue;
            d.value = __amShape(__amOverLike(d.value, names[i]), d.value);
            __defProp(__amArrProto, names[i], d);
        }
    }
    function __amOverLike(native, name) {
        return function() {
            if (!__isArray(this)) return (name === 'pop' ? __amChanged(name, __amThis(native, this), arguments) : __amSought(native, name, __amThis(native, this), arguments));
            if (name === 'at') __amNumbers(arguments, 1);
            return __amRawApply(native, this, arguments);
        };
    }
    // What an array iterator steps over in place of an object that is not an array: the
    // length it reads at each step is paid, and the one item the step may read next is the
    // object's own. A typed array keeps its length to itself; any other view is an object
    // like the rest. That item is an accessor all of them share, put at the step's index when
    // the length is read, so a stand-in holds two fields.
    function __amStepList(o) { this.o = o; this.at = -1; }
    var __amStepProto = __amStepList.prototype = { __proto__: null }, __amStepAt = -1;
    var __amStepItem = { __proto__: null, configurable: true, get: function() { return this.o[this.at]; } };
    __defProp(__amStepProto, 'length', { get: function() {
        var n = __amToLength(__amNum(this.o.length));
        if (this.at + 1 >= n) return 0;
        this.at++;
        if (__amStepAt >= 0) delete __amStepProto[__amStepAt];
        __defProp(__amStepProto, __amStepAt = this.at, __amStepItem);
        return n;
    } });
    function __amSteppedOver(o) { return !__amIsObj(o) || __isArray(o) || __amIsTyped(o) ? o : new __amStepList(o); }
    function __amSought(native, name, o, a) {
        var len = __amLen(o), i, v;
        if (name === 'at') {
            i = __amNum(a[0]);
            i = i !== i ? 0 : i - (i % 1 || 0);
            if (i < 0) i += len;
            return i >= 0 && i < len ? o[i] : undefined;
        }
        __amCallback(native, a[0]);
        var back = name === 'findLast' || name === 'findLastIndex', index = name === 'findIndex' || name === 'findLastIndex';
        for (i = back ? len - 1 : 0; back ? i >= 0 : i < len; i += back ? -1 : 1) {
            v = o[i];
            if (__amCall(a[0], a[1], v, i, o)) return index ? i : v;
        }
        return index ? -1 : undefined;
    }
    // ----- end allocation meter arguments converted to a number -----
`;

// What the wrapper does with the arguments of a function the table names.
const NUMBER_STEPS = `if (numbers === ${STEPPED}) self = __amSteppedOver(self); else __amNumbers(args, numbers); if (args.length > 0) { if (numbers === ${ANSWER}) args[0] = __amAnswer(args[0]); else if (numbers === ${WORDED}) args[0] = __amWorded(args[0]); }`;

module.exports = { NUMBER_ARGUMENTS, NUMBER_HELPERS, NUMBER_STEPS };
