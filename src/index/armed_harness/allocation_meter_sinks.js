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
 *     and Object.assign pays for the index and length growth of its target.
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
    // (ToUint32, then ToNumber) so the engine stores a number and coerces nothing.
    function __amCharge(o, p, x) {
        if (p === 'length' && __isArray(o)) {
            var n = x;
            if (__amIsObj(n)) {
                var u = n >>> 0, d = +n;
                if (u !== d) throw new __amRangeError('Invalid array length');
                n = u;
            }
            __amLengthGrow(o, n);
            return n;
        }
        __amIndexGrow(o, p);
        return x;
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
        var sink = __amIsObj(o) && (k === 'length' ? __isArray(o) : __amIsObj(k));
        // The key is taken back at once, so only a call made by hand leaves one behind.
        if (__amKTop > 64) __amKTop = 0;
        if (!sink) { __amIndexGrow(o, k); __amKeys[__amKTop++] = k; return o; }
        __gas(${BASE});
        __amKeys[__amKTop++] = 'v';
        return strict ? __amSinkStrict(o, k) : __amSinkLoose(o, k);
    }
    function __amSinkKey() {
        var k = __amKTop > 0 ? __amKeys[--__amKTop] : undefined;
        __amKeys[__amKTop] = undefined;
        return k;
    }
    // An index key opens an element gap in a fresh object: up to the index plus one,
    // or the sparse limit for a key that is an object (charged without converting it).
    function __amLiteralKey(k) {
        var i = __amIsObj(k) ? 1024 : __amIndex(k);
        if (i >= 0) __amSlots(i < 1025 ? i + 1 : 1025);
    }

    // push adds one slot per argument in every call form (unshift and splice are
    // priced under the legacy length meter); on an object that is not an array the
    // first new index can also open a gap above its highest charged index.
    function __amGrowFrom(o) {
        if (!__amIsObj(o) || __isArray(o)) return;
        var n = __amReadLength(o);
        // A length only contract code can answer may open the widest gap there is.
        if (n < 0) __amSlots(1025); else __amIndexGrow(o, n);
    }
    var __amPushNative = Array.prototype.push;
    // A strict method, so like the native it is not constructible, has no own
    // prototype, arguments or caller, and leaves a null or primitive receiver as is.
    __defProp(Array.prototype, 'push', { value: { push(item) {
        'use strict';
        __amSlots(arguments.length); __amGrowFrom(this);
        return __amPushNative.apply(this, arguments);
    } }.push, writable: true, configurable: true, enumerable: false });

    // Object.assign onto an array whose sources carry an own enumerable length is
    // done here, key by key in the native order, so the length store is charged
    // with its value; any other target pays its index growth from the source keys.
    function __amOwnKeys(o) {
        var out = __amNullArray(), names = __ownNames(o), syms = __ownSyms(o), i;
        for (i = 0; i < names.length; i++) out[out.length] = names[i];
        for (i = 0; i < syms.length; i++) out[out.length] = syms[i];
        return out;
    }
    function __amHasLength(sources) {
        for (var i = 1; i < sources.length; i++) {
            if (!__amIsObj(sources[i])) continue;
            var d = __getOwnDesc(sources[i], 'length');
            if (d && d.enumerable) return true;
        }
        return false;
    }
    function __amAssignInto(to, sources) {
        'use strict';
        for (var i = 1; i < sources.length; i++) {
            if (sources[i] == null) continue;
            var from = __amObject(sources[i]), keys = __amOwnKeys(from);
            for (var j = 0; j < keys.length; j++) {
                var d = __getOwnDesc(from, keys[j]);
                if (!d || !d.enumerable) continue;
                var v = from[keys[j]];
                to[keys[j]] = __amCharge(to, keys[j], v);
            }
        }
        return to;
    }
    function __amAssignGrow(to, sources) {
        for (var i = 1; i < sources.length; i++) {
            var s = sources[i], hi = -1;
            if (typeof s === 'string' || __isArray(s)) hi = s.length - 1;
            else if (__amIsObj(s)) {
                var ks = __okeys(s);
                for (var j = 0; j < ks.length; j++) { var x = __amIndex(ks[j]); if (x > hi) hi = x; }
            }
            if (hi >= 0) __amIndexGrow(to, hi);
        }
    }
    // Returns true when the assign was done here.
    function __amAssign(args) {
        var to = args[0];
        if (__isArray(to) && __amHasLength(args)) { __amAssignInto(to, args); return true; }
        if (__amIsObj(to)) __amAssignGrow(to, args);
        return false;
    }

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
        if (__amIsView && __amIsView(x)) { var n = __amViewLength(x); __amPaid(${SLOT} * n); __amSlots(2 * n); return x; }
        var s = __amSetSize(x);
        // Each Map entry is also a fresh pair.
        if (s > 0) { __amPaid(${SLOT} * s); __amSlots(__amIsMap(x) ? 3 * s : s); return x; }
        var it = __getOwnDesc(x, __amIterSym);
        if (it && (it.value === __amArrValues || it.value === __amPricedValues)) { __amPaid(${SLOT} * __amDataLength(x)); return x; }
        return __amIterFor(x);
    }
    // ----- end allocation meter sinks -----
`;

module.exports = { SINK_HELPERS };
