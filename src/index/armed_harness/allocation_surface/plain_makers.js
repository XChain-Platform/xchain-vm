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
 * XChain VM: contract values read once, and the results built from them
 *
 * A native that sizes its result from an object must not be handed one a contract
 * made: a getter, an iterator, a conversion or a claimed length can answer the
 * native differently from the charge that was made for it. Helper block of the
 * allocation meter rule (../allocation_meter.js) and the only place that reads such
 * an object for a built-in:
 *   - intake: __amLen, __amListed, __amEach and __amPlainList read a length, a key
 *     list or an iteration once, and every slot is paid before it is stored;
 *   - output: __amDefine stores into what the harness builds, as a literal does, so no
 *     setter on a prototype sees it; __amGapTo pays for the element gap a key opens,
 *     by the highest index so far, for every key, whatever kind of entry named it;
 *   - makers: the Object statics, groupBy, Array.from and Array.of, the collection
 *     constructors and the JSON.parse reviver walk are written here over those two.
 * The array methods are in array_makers.js. A native these call receives only
 * primitives and lists the harness made (native_treatment.js states it by name).
 ********************************************************************/
// @ts-nocheck
'use strict';

const { ALLOCATION_BASE_GAS: BASE, ALLOCATION_SLOT_GAS: SLOT, PROPERTY_GAS: PROPERTY, CONSTRUCT_GAS } = require('../../../metering/allocation_costs.js');

// Gas per entry, by Object enumerator: a slot for each result element, plus a key
// string, a pair array or a descriptor object where one is made.
const OBJECT_UNITS = {
    keys: 2 * SLOT, getOwnPropertyNames: 2 * SLOT, getOwnPropertySymbols: SLOT, values: SLOT,
    entries: SLOT + BASE + 2 * SLOT, getOwnPropertyDescriptors: SLOT + BASE + 4 * SLOT,
    assign: PROPERTY, fromEntries: PROPERTY,
};
// A fresh array, with the store its first push makes.
const ARRAY_GAS = 5;
// A fresh collection, before its entries.
const COLLECTION_GAS = 6;

const INTAKE_HELPERS = `    // ----- allocation meter: contract values read once -----
    var __amSlotDesc = { __proto__: null, value: undefined, writable: true, enumerable: true, configurable: true };
    // One data property on an object or array, as a literal makes it.
    function __amDefine(o, k, v) {
        __amSlotDesc.value = v;
        __defProp(o, k, __amSlotDesc);
        __amSlotDesc.value = undefined;
    }
    // Pays for the gap key k opens in an element store that reaches hi and holds held
    // entries; returns how far the store reaches after it.
    function __amGapTo(k, hi, held) {
        var x = __amIndex(k);
        if (x < hi) return hi;
        __amGapSlots(x + 1 - hi, held);
        return x + 1;
    }
    // The length of an object, read once.
    function __amLen(o) { return __isArray(o) ? o.length : __amPaidLength(o.length); }
    // The object a method runs on; null and undefined throw as the native does.
    function __amThis(native, v) { return v === null || v === undefined ? __amCall(native, v) : __amObject(v); }
    // A key list of an object, each key paid: the ones that exist only once they are
    // listed before the listing, with the string each is made as, and the rest as soon as
    // it has counted them.
    function __amListed(lister, o, per) {
        var v = __isArray(o) ? o.length : __amVirtualKeys(o);
        if (v > 0) __gas(v * (per > ${2 * SLOT} ? per : ${2 * SLOT}));
        var keys = lister(o);
        if (keys.length > v) __gas((keys.length - v) * per);
        return keys;
    }
    // The own enumerable value under a key, or __amNone: a data property from its
    // descriptor, an accessor by one read.
    function __amOwnValue(o, k) {
        var d = __getOwnDesc(o, k);
        if (d === undefined || !d.enumerable) return __amNone;
        return __amCall(__hasOwn, d, 'value') ? d.value : o[k];
    }
    function __amClose(it) {
        try { var stop = it.return; if (stop !== undefined && stop !== null) __amCall(stop, it); } catch (e) {}
    }
    // Walks an iterable, make being its iterator method, already read. Each item pays per
    // gas before take sees it, and a pair a built-in iterator made pays for itself.
    function __amWalk(x, make, per, take) {
        var i = 0;
        if (typeof make !== 'function') throw new __amTypeError(typeof x + ' is not iterable');
        if (__isArray(x) && make === __amPricedValues && __amPlainCount(x) >= 0) {
            for (; i < x.length; i++) { __amDue(per + 1); take(x[i], i); }
            __amPay();
            return i;
        }
        var it = __amCall(make, x);
        if (!__amIsObj(it)) throw new __amTypeError('Result of the Symbol.iterator method is not an object');
        return __amDrainOpen(it, it.next, per, take);
    }
    function __amDrainOpen(it, next, per, take) {
        var paired = false, i;
        if (typeof next !== 'function') throw new __amTypeError(typeof next + ' is not a function');
        for (i = 0; i < __amPricedNexts.length; i++) if (next === __amPricedNexts[i]) { next = __amIterNexts[i]; paired = true; }
        for (i = 0;; i++) {
            __amDue(per + 1);
            var r = __amCall(next, it);
            if (!__amIsObj(r)) throw new __amTypeError('Iterator result ' + __amText(r) + ' is not an object');
            if (r.done) { __amPay(); return i; }
            var v = r.value;
            if (paired && __isArray(v) && v.length === 2) __amDue(${BASE + 2 * SLOT});
            try { take(v, i); } catch (e) { __amClose(it); throw e; }
        }
    }
    function __amEach(x, per, take) { return __amWalk(x, x[__amIterSym], per, take); }
    // The items of an iterable or an array-like as a harness list with no prototype, so
    // a native that takes it reads it by index and runs no contract code.
    function __amPlainList(x, per, convert) {
        var out = __amNullArray(), make = x[__amIterSym];
        if (make !== undefined && make !== null) {
            __amWalk(x, make, per, function(v, i) { out[i] = v; });
            return out;
        }
        for (var i = 0, n = __amLen(x); i < n; i++) { __amDue(per + 1); out[i] = convert ? __amNum(x[i]) : x[i]; }
        __amPay();
        return out;
    }
    // The items of an iterable, and of nothing else, as an iterable the harness owns.
    function __amPlainIterable(x, per) {
        var list = __amNullArray();
        __amEach(x, per, function(v, i) { list[i] = v; });
        return { [__amIterSym]: function() {
            var i = 0;
            return { next: function() { return i < list.length ? { done: false, value: list[i++] } : { done: true, value: undefined }; } };
        } };
    }
`;

const OBJECT_MAKERS = `    // ----- allocation meter: results built from contract values -----
    // The enumerators and copiers of Object, by name, in place of each native.
    var __amAssignNative;
    function __amObjectMaker(name, native) {
        var per = (${JSON.stringify(OBJECT_UNITS)})[name];
        if (per === undefined) return native;
        if (name === 'assign') { __amAssignNative = native; return __amAssignInto; }
        if (name === 'fromEntries') return function(entries) { return __amFromEntries(native, entries); };
        return function(value) {
            var o = __amThis(native, value);
            if (name === 'getOwnPropertyNames') return __amListed(__ownNames, o, per);
            if (name === 'getOwnPropertySymbols') return __amListed(__ownSyms, o, per);
            if (name === 'keys') return __amListed(__okeys, o, per);
            if (name === 'getOwnPropertyDescriptors') return __amDescriptors(o, per);
            var keys = __amListed(__okeys, o, 1), out = [];
            for (var i = 0; i < keys.length; i++) {
                var v = __amOwnValue(o, keys[i]);
                if (v === __amNone) continue;
                __amDue(per);
                __amDefine(out, out.length, name === 'values' ? v : [keys[i], v]);
            }
            __amPay();
            return out;
        };
    }
    function __amDescriptors(o, per) {
        var r = {}, keys = __amOwnKeys(o), hi = 0;
        for (var i = 0; i < keys.length; i++) {
            var d = __amRawOwnDesc(o, keys[i]);
            if (d === undefined) continue;
            __amDue(per);
            hi = __amGapTo(keys[i], hi, i);
            __amDefine(r, keys[i], d);
        }
        __amPay();
        return r;
    }
    function __amFromEntries(native, entries) {
        if (entries === undefined || entries === null) return native(entries);
        var r = {}, hi = 0;
        __amEach(entries, ${PROPERTY}, function(item, i) {
            if (!__amIsObj(item)) throw new __amTypeError('Iterator value ' + __amText(item) + ' is not an entry object');
            var k = item[0], v = item[1];
            k = __amKeyOf(k);
            hi = __amGapTo(k, hi, i);
            __amDefine(r, k, v);
        });
        return r;
    }
    // Every own key of o, strings before symbols, each paid a gas.
    function __amOwnKeys(o) {
        var out = __amNullArray(), names = __amListed(__ownNames, o, 1), syms = __amListed(__ownSyms, o, 1), i;
        for (i = 0; i < names.length; i++) out[out.length] = names[i];
        for (i = 0; i < syms.length; i++) out[out.length] = syms[i];
        return out;
    }
    // Object.assign key by key in the native order, each store paid with the key and
    // value it makes.
    function __amAssignInto(target) {
        var to = __amThis(__amAssignNative, target);
        for (var i = 1; i < arguments.length; i++) {
            if (arguments[i] === undefined || arguments[i] === null) continue;
            var from = __amObject(arguments[i]), keys = __amOwnKeys(from);
            for (var j = 0; j < keys.length; j++) {
                var v = __amOwnValue(from, keys[j]);
                if (v === __amNone) continue;
                __amDue(${PROPERTY});
                to[keys[j]] = __amCharge(to, keys[j], v);
            }
        }
        __amPay();
        return to;
    }
    // Object.groupBy and Map.groupBy: a slot in a group for each item, and for each new
    // group its array, its entry and the element gap its key opens. A Map pays a lookup for
    // each item and one more to store a new group, as get and set do.
    function __amGrouped(native, isMap, items, callback) {
        if (items === undefined || items === null || typeof callback !== 'function') return native(items === undefined || items === null ? items : [], callback);
        var r = isMap ? new __amMap() : { __proto__: null }, hi = 0, held = 0;
        __amEach(items, ${2 * SLOT}, function(value, index) {
            var key = callback(value, index), group;
            if (isMap) __amLookup(r, key, __amMapSize); else key = __amKeyOf(key);
            group = isMap ? __amCall(__amMapGet, r, key) : r[key];
            if (group === undefined) {
                __gas(${BASE + SLOT + PROPERTY});
                group = [];
                if (isMap) { __amLookup(r, key, __amMapSize); __amCall(__amRawMapSet, r, key === 0 ? 0 : key, group); }
                else { hi = __amGapTo(key, hi, held++); r[key] = group; }
            }
            __amDefine(group, group.length, value);
        });
        return r;
    }
    // Iterator.prototype.toArray: a harness array, an item paid before it is stored; the
    // walk's own gas a step is part of the slot, as the legacy charge comes after it.
    function __amToList() {
        if (!__amIsObj(this)) throw new __amTypeError('Iterator.prototype.toArray called on non-object');
        var out = [];
        __amDrainOpen(this, this.next, ${SLOT - 1}, function(v, i) { __amDefine(out, i, v); });
        return out;
    }
    // Array.from and Array.of: the result is a harness array, or what a constructor the
    // contract names returns, whose own gaps are paid as each item is stored.
    function __amAdd(r, k, v, guest) {
        if (guest) { __amIndexGrow(r, k); v = __amElement(r, k, v); }
        __amDefine(r, k, v);
    }
    function __amEnd(r, n, guest) {
        if (guest) { if (__isArray(r)) __amLengthGrow(r, n); }
        r.length = n;
        return r;
    }
    function __amArrayFrom(C, items, mapFn, thisArg) {
        if (items === undefined || items === null || (mapFn !== undefined && typeof mapFn !== 'function'))
            return __amCall(__amFrom, __amArrayNative, items === undefined || items === null ? items : [], mapFn);
        var guest = C !== __amArrayWrapper && C !== __amArrayNative && __amIsCtor(C), make = items[__amIterSym], r, n = 0;
        if (guest) __gas(${CONSTRUCT_GAS});
        if (make !== undefined && make !== null) {
            r = guest ? new C() : [];
            n = __amWalk(items, make, ${SLOT}, function(v, i) { __amAdd(r, i, mapFn === undefined ? v : __amCall(mapFn, thisArg, v, i), guest); });
            return __amEnd(r, n, guest);
        }
        var from = __amObject(items), len = __amLen(from);
        r = guest ? new C(len) : [];
        for (; n < len; n++) {
            __amDue(${SLOT + 1});
            __amAdd(r, n, mapFn === undefined ? from[n] : __amCall(mapFn, thisArg, from[n], n), guest);
        }
        __amPay();
        return __amEnd(r, len, guest);
    }
    function __amArrayOf(C, items) {
        var guest = C !== __amArrayWrapper && C !== __amArrayNative && __amIsCtor(C), n = items.length, r;
        if (guest) __gas(${CONSTRUCT_GAS});
        r = guest ? new C(n) : [];
        for (var i = 0; i < n; i++) __amAdd(r, i, items[i], guest);
        return __amEnd(r, n, guest);
    }
    // A collection filled from a contract's source through its own insert method, which
    // pays for each entry; the native constructor gets no argument.
    function __amCollect(name, Orig, source) {
        __gas(${COLLECTION_GAS});
        var r = new Orig(), keyed = name === 'Map' || name === 'WeakMap', add = r[keyed ? 'set' : 'add'];
        if (source === undefined || source === null) return r;
        __amEach(source, 1, function(item) {
            if (!keyed) { __amCall(add, r, item); return; }
            if (!__amIsObj(item)) throw new __amTypeError('Iterator value ' + __amText(item) + ' is not an entry object');
            __amCall(add, r, item[0], item[1]);
        });
        return r;
    }
`;

const REVIVE_HELPERS = `    // The reviver walk of JSON.parse. A reviver can graft any object of its own onto the
    // tree, so the walk lists and stores here, on a stack of its own that the structural
    // depth limit bounds. The context object a reviver gets carries no source text.
    function __amRevive(root, fn) {
        var stack = __amNullArray(), top = 0, holder = {}, f, p, r, k;
        __amDefine(holder, '', root);
        stack[0] = __amReviveFrame(holder, '');
        for (;;) {
            f = stack[top];
            if (f.i < f.n) {
                k = f.keys === null ? '' + f.i : f.keys[f.i];
                f.i++;
                if (++top > __NR_DEPTH_LIMIT + 1) { __stackPoison = true; throw __stackError(); }
                stack[top] = __amReviveFrame(f.val, k);
                continue;
            }
            r = __amCall(fn, f.holder, f.key, f.val, {});
            stack[top] = undefined;
            if (--top < 0) return r;
            p = stack[top].val;
            try { if (r === undefined) delete p[f.key]; else { __amIndexGrow(p, f.key); __amDefine(p, f.key, __amElement(p, f.key, r)); } }
            catch (e) { if (__stackPoison) throw e; __gas(1); }
        }
    }
    function __amReviveFrame(holder, key) {
        __gas(${BASE});
        var v = holder[key], keys = null, n = 0;
        if (__isArray(v)) n = v.length;
        else if (__amIsObj(v)) { keys = __amListed(__okeys, v, ${2 * SLOT}); n = keys.length; }
        return { __proto__: null, holder: holder, key: key, val: v, keys: keys, n: n, i: 0 };
    }
    var __amIsRawNative = JSON.isRawJSON;
    function __amIsRaw(v) { return typeof __amIsRawNative === 'function' && __amIsRawNative(v); }
    function __amJsonParse(native) {
        return function(text, reviver) {
            // Below the depth guard's start the wrapper hands an object on unconverted.
            if (__amIsObj(text)) { text = __amText(text); __gas(text.length); __amParse(text); }
            var v = native(text);
            return typeof reviver === 'function' ? __amRevive(v, reviver) : v;
        };
    }
    // ----- end allocation meter results built from contract values -----
`;

const PLAIN_HELPERS = INTAKE_HELPERS + OBJECT_MAKERS + REVIVE_HELPERS;

module.exports = { PLAIN_HELPERS, OBJECT_UNITS, ARRAY_GAS };
