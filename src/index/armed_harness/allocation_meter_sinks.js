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
 * XChain VM: allocation meter write sinks, mutators and iterator drains
 *
 * Second helper block of the allocation meter rule (allocation_meter.js),
 * inserted after allocation_meter_helpers.js.
 *   - Write sinks. A member write whose growth depends on its final key or on
 *     the value stored (a 'length' key, an object key, a compound or pattern
 *     write) hands its receiver and key to __gas('t'|'T', o, k). For an array
 *     length or an object key the harness returns a sink whose accessor reads
 *     and stores through the real receiver, coercing the key exactly as often
 *     as the engine would and charging for the final key and value before the
 *     store; 'T' builds the sink in strict code so a failed store throws as the
 *     contract's own strict write does. Any other write keeps its receiver.
 *   - Native writers. push, unshift, splice, fill and copyWithin pay per slot
 *     they can create whatever form calls them (call, apply, bind, an alias),
 *     and Object.assign pays each store it makes (allocation_surface/plain_makers.js).
 *   - Iterator drains. A spread, array rest, Array.from or toArray over a
 *     builtin Array, Map, Set or String iterator drains it through a metered
 *     next that charges each slot before the native yields it.
 ********************************************************************/
// @ts-nocheck
'use strict';

const costs = require('../../metering/allocation_costs.js');

const { ALLOCATION_BASE_GAS: BASE, ALLOCATION_SLOT_GAS: SLOT } = costs;

const SINK_HELPERS = `    // ----- allocation meter: write sinks, native writers, iterator drains -----
    var __amKeys = __amNullArray(), __amKTop = 0;
    var __amObject = Object;
    var __amRangeError = RangeError;
    var __amIterSym = Symbol.iterator;
    var __amArrValues = __getOwnDesc((function() { return arguments; })(), __amIterSym).value;
    function __amIsObj(v) { return v !== null && (typeof v === 'object' || typeof v === 'function'); }
    // One ToPropertyKey of k, as a computed key in a fresh literal performs it.
    function __amKeyOf(k) {
        if (!__amIsObj(k)) return k;
        var lit = { [k]: 0 };
        var names = __ownNames(lit);
        return names.length ? names[0] : __ownSyms(lit)[0];
    }
    // The value an array length store will hold, coerced as ArraySetLength does
    // (ToUint32, then ToNumber) so the engine stores a number and coerces nothing. Text
    // converts to the same number both times, so it is converted once, and not at all for an
    // array whose length cannot be written: the engine refuses that store first.
    function __amCharge(o, p, x) {
        if (p === 'length' && __isArray(o)) {
            var n = x;
            if (typeof n === 'string' && !__getOwnDesc(o, 'length').writable) return n;
            if (__amIsObj(n) || typeof n === 'string') {
                var d = __amNum(n), u = d >>> 0;
                if (__amIsObj(n)) d = __amNum(n);
                if (u !== d) throw new __amRangeError('Invalid array length');
                n = u;
            }
            __amLengthGrow(o, n);
            return n;
        }
        if (p === 'prototype' && typeof o === 'function') __amLinkTo(x);
        __amIndexGrow(o, p);
        return __amStored(o, p, x);
    }
    // The sink of sloppy contract code: a store the object refuses is dropped.
    function __amSinkLoose(o, k) {
        return { get v() { return o[k]; }, set v(x) { var p = __amKeyOf(k); __amStore(o, p, __amCharge(o, p, x)); } };
    }
    function __amSinkStrict(o, k) {
        'use strict';
        return { get v() { return o[k]; }, set v(x) { var p = __amKeyOf(k); o[p] = __amCharge(o, p, x); } };
    }
    function __amSinkFor(strict, o, k) {
        var sink = __amIsObj(o) && (k === 'length' ? __isArray(o) : (k === 'prototype' ? typeof o === 'function' : __amIsObj(k)));
        // The key is taken back at once, so only a call made by hand leaves one behind.
        if (__amKTop > 64) __amKTop = 0;
        // An element of a typed array is a number: a store that reaches one converts its value.
        if (!sink && !(__amIsNumberKey(k) && __amConverts(o, k))) { __amIndexGrow(o, k); __amKeys[__amKTop++] = k; return o; }
        if (sink) __gas(${BASE});
        __amKeys[__amKTop++] = 'v';
        return strict ? __amSinkStrict(o, k) : __amSinkLoose(o, k);
    }
    function __amSinkKey() {
        var k = __amKTop > 0 ? __amKeys[--__amKTop] : undefined;
        __amKeys[__amKTop] = undefined;
        return k;
    }
    // The receiver and key of a compound member write, from the code that takes both to
    // the one that reads the old value. No contract code runs between them.
    var __amMember, __amMemberKey;
    function __amMemberValue() {
        var o = __amMember, k = __amMemberKey;
        __amMember = __amMemberKey = undefined;
        return o[k];
    }
    // The sources of the destructuring assignments under way whose object rest runs late, each
    // with the contract frames that were open when it began. A default that throws leaves its
    // source behind; the frame that catches was entered later than any assignment still under
    // way, so the ones above the frames now open are the ones left behind.
    var __amRests = __amNullArray(), __amRestAt = __amNullArray(), __amRestN = 0;
    function __amDropRests() {
        var frames = typeof __nstActN === 'number' && __nstOn ? __nstActN : __stackDepth;
        while (__amRestN > 0 && __amRestAt[__amRestN - 1] > frames) __amRests[--__amRestN] = undefined;
        return frames;
    }
    function __amKeepRest(x) {
        __gas(${4 * SLOT});
        var frames = __amDropRests();
        __amRests[__amRestN] = x; __amRestAt[__amRestN++] = frames;
        return x;
    }
    function __amTakeRest() {
        __amDropRests();
        if (__amRestN === 0) return undefined;
        var x = __amRests[--__amRestN];
        __amRests[__amRestN] = undefined;
        return x;
    }
    // An index key opens an element gap in a fresh object: up to the index plus one,
    // or the sparse limit for a key that is an object (charged without converting it).
    function __amLiteralKey(k) {
        var i = __amIsObj(k) ? 1024 : __amIndex(k);
        if (i >= 0) __amSlots(i < 1025 ? i + 1 : 1025);
    }

    // push on an array adds one slot per argument in every call form; on any other object, and
    // on an array over a typed array, it is built in the harness (allocation_surface/array_makers.js).
    var __amPushNative = Array.prototype.push;
    // A strict method, so like the native it is not constructible, has no own
    // prototype, arguments or caller, and leaves a null or primitive receiver as is.
    __defProp(Array.prototype, 'push', { value: { push(item) {
        'use strict';
        __amSlots(arguments.length);
        if (!__isArray(this) || __amOverTyped(this)) return __amChanged('push', __amThis(__amPushNative, this), arguments);
        return __amPushNative.apply(this, arguments);
    } }.push, writable: true, configurable: true, enumerable: false });

    // Builtin iterators drained by a spread, an array rest, Array.from or toArray
    // run through a metered next: a slot per step before the native yields it, and
    // the fresh pair an entries step returns, before the consumer keeps it.
    var __amIterBase = __getProto(__getProto([].values()));
    var __amIterProtos = [__getProto([].values()), __getProto(new Map().entries()),
        __getProto(new Set().values()), __getProto(''[__amIterSym]())];
    var __amIterNexts = [];
    for (var __ami = 0; __ami < __amIterProtos.length; __ami++)
        __amIterNexts[__ami] = __getOwnDesc(__amIterProtos[__ami], 'next').value;
    var __amBaseIter = __getOwnDesc(__amIterBase, __amIterSym);
    function __amPlainIter(x, p, i) {
        if (__ownNames(x).length || __ownSyms(x).length) return false;
        var d = __getOwnDesc(p, 'next'), b = __getOwnDesc(__amIterBase, __amIterSym);
        if (!d || (d.value !== __amIterNexts[i] && d.value !== __amPricedNexts[i]) || !b || b.value !== __amBaseIter.value) return false;
        return !__getOwnDesc(p, 'return') && !__getOwnDesc(__amIterBase, 'return') &&
            !__getOwnDesc(__amObject.prototype, 'return');
    }
    function __amIterFor(x) {
        if (x === null || typeof x !== 'object') return x;
        var p = __getProto(x);
        for (var i = 0; i < __amIterProtos.length; i++) {
            if (p !== __amIterProtos[i]) continue;
            if (!__amPlainIter(x, p, i)) return x;
            __gas(${BASE});
            var next = __amIterNexts[i], pairs = i < 3, w = {};
            w[__amIterSym] = function() { return w; };
            w.next = function() {
                __amPaid(${SLOT});
                var r = __amCall(next, x);
                if (pairs && !r.done && __isArray(r.value) && r.value.length === 2) __gas(${BASE + 2 * SLOT});
                return r;
            };
            return w;
        }
        return x;
    }
    var __amViewLen = __getOwnDesc(__getProto(Uint8Array.prototype), 'length');
    function __amViewLength(x) {
        try { return __amCall(__amViewLen.get, x); } catch (e) { return 0; }
    }
    // The source a spread or array rest copies, with its slots charged first.
    function __amSpreadSource(x) {
        if (typeof x === 'string' || __isArray(x)) { __amPaid(${SLOT} * x.length); return x; }
        if (x === null || typeof x !== 'object') return x;
        if (__amIsView && __amIsView(x)) { __amPaid(${3 * SLOT} * __amViewLength(x)); return x; }
        var s = __amSetSize(x);
        if (s > 0) { __amPaid(${SLOT} * s * __amItemSlots(x)); return x; }
        var it = __getOwnDesc(x, __amIterSym);
        if (it && (it.value === __amArrValues || it.value === __amPricedValues)) { __amPaid(${SLOT} * __amDataLength(x)); return x; }
        return __amIterFor(x);
    }
    // The list an array rest pattern walks: a fresh harness list, whose items a replaced
    // iterator method would answer for a second time.
    function __amOwnList(list) {
        if (__amPlainCount(list) >= 0) return list;
        __defProp(list, __amIterSym, { value: function() {
            var i = 0;
            return { next: function() { return i < list.length ? { done: false, value: list[i++] } : { done: true, value: undefined }; } };
        }, writable: true, configurable: true, enumerable: false });
        return list;
    }
    // ----- end allocation meter sinks -----
`;

module.exports = { SINK_HELPERS };
