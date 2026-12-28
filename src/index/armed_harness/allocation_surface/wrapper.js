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
 * XChain VM: the shared wrapper the allocation price table drives
 *
 * Last helper block of the allocation meter rule (../allocation_meter.js).
 * Every table entry (price_table.js) that carries its own price is wrapped
 * here, outside any wrapper another rule installed: the wrapper works out the
 * entry's worst case from its receiver and arguments, charges it, then calls
 * the function it stands for. A receiver or argument the native would convert
 * to a string is converted once here, in the native order, and handed on
 * converted. The wrapper is a strict method with the name, length and
 * attributes of the function it replaces, and Function.prototype.toString
 * reads that function's own text.
 *
 * Installing outside the other rules needs their properties still
 * configurable, so under this rule __lockMethod records each lock
 * (__amLock) and the locks are applied for real once the table is installed.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { PRICE_TABLE, TYPED } = require('./price_table.js');
const { WORK_UNITS } = require('./work_meter.js');
const { NUMBER_ARGUMENTS, NUMBER_STEPS } = require('./number_arguments.js');
const { ALLOCATION_SLOT_GAS: SLOT, CONSTRUCT_GAS } = require('../../../metering/allocation_costs.js');

// A key a freeze or seal turns into a dictionary entry, and the pair an iterator step returns.
const KEY_GAS = 4;
const PAIR_GAS = 2;

// Harness expressions for the holders no global names, by their surface path.
const HOLDERS = {
    'Function.prototype': '__amFnProto',
    'ArrayIterator.prototype': '__amIterProtos[0]',
    'MapIterator.prototype': '__amIterProtos[1]',
    'SetIterator.prototype': '__amIterProtos[2]',
    'StringIterator.prototype': '__amIterProtos[3]',
    'IteratorHelper.prototype': '__amHelperProto',
    'WrapForValidIterator.prototype': '__amValidProto',
    'Iterator.prototype': '__amIterBase',
    'String.prototype': "__getProto('')",
    'Number.prototype': '__getProto(0)',
    'Symbol.prototype': '__getProto(__amIterSym)',
    'TypedArray': '__amTyped',
    'TypedArray.prototype': '__amTyped && __amTyped.prototype',
    'proto(Function.prototype)': '__amObject.prototype',
    'globalThis': 'globalThis',
};

// Second names of a priced function on the same holder.
const ALIASES = {
    'globalThis.Array.prototype.values': ['[Symbol.iterator]'],
    'TypedArray.prototype.values': ['[Symbol.iterator]'],
    'globalThis.Map.prototype.entries': ['[Symbol.iterator]'],
    'globalThis.Set.prototype.values': ['.keys', '[Symbol.iterator]'],
};

function splitPath(path) {
    const mode = path.startsWith('get ') ? 1 : (path.startsWith('set ') ? 2 : 0);
    const name = mode ? path.slice(4) : path;
    const symbol = /^(.*)\[Symbol\.([a-zA-Z]+)\]$/.exec(name);
    if (symbol) return { mode, holder: symbol[1], key: 'Symbol.' + symbol[2] };
    const dot = name.lastIndexOf('.');
    return { mode, holder: name.slice(0, dot), key: JSON.stringify(name.slice(dot + 1)) };
}

function holderExpression(holder) {
    if (HOLDERS[holder]) return HOLDERS[holder];
    if (!/^globalThis(\.[A-Za-z]+)+$/.test(holder)) throw new Error('xchain-vm: no harness holder for ' + holder);
    const names = holder.split('.');
    return names.slice(1).map((n, i) => names.slice(0, i + 2).join('.')).join(' && ');
}

// One line per priced function: the wrapper call and, for a second name, the reuse.
// Every function a contract may call: the table less its refused rows. Each refused row
// is replaced by one thrower before the locks are taken; the surface walk test fails on
// any reachable function the table does not name.
const ALLOWED = [...PRICE_TABLE].filter(([, e]) => !e.deny).map(([p]) => p).sort();

function denyLines() {
    return [...PRICE_TABLE].filter(([, e]) => e.deny).map(([p]) => {
        const at = splitPath(p);
        return '    __amDeny(' + holderExpression(at.holder) + ', ' + at.key + ');';
    }).join('\n');
}

function installLines() {
    const lines = [];
    for (const [path, entry] of PRICE_TABLE) {
        const numbers = NUMBER_ARGUMENTS.get(path) || 0;
        if (entry.by || entry.ctor || entry.source || (entry.gas === undefined && numbers === 0)) continue;
        const real = path === 'arguments[Symbol.iterator]' ? 'globalThis.Array.prototype.values' : path;
        const at = splitPath(real);
        const args = [holderExpression(at.holder), at.key, at.mode, entry.gas || 0, entry.k || 0,
            entry.unit ? '__amMeasure.' + entry.unit : 'null', entry.post ? '__amPosts.' + entry.post : 'null', !!entry.held,
            '[' + (ALIASES[real] || []).map((a) => splitPath('x' + a).key).join(', ') + ']', numbers];
        lines.push('    __amPriceAt(' + args.join(', ') + ');');
    }
    return lines.join('\n');
}

const WRAPPER_HELPERS = `    // ----- allocation meter: price table wrappers -----
    var __amRawApply = typeof __nstApplyN === 'function' ? __nstApplyN : __amApply;
    var __amTyped = typeof Uint8Array === 'function' ? __getProto(Uint8Array) : null;
    var __amHelperProto = __amIterBase.take ? __getProto(__amCall(__amIterBase.take, [].values(), 0)) : null;
    var __amValidProto = typeof Iterator === 'function' && Iterator.from ?
        __getProto(Iterator.from({ next: function() { return { done: true }; } })) : null;
    var __amByteLen = __getOwnDesc(__getProto(Uint8Array.prototype), 'byteLength').get;
    var __amBufLen = __getOwnDesc(ArrayBuffer.prototype, 'byteLength').get;
    var __amDescGet = __getOwnDesc(__getProto(__amIterSym), 'description').get;
    var __amTagSym = Symbol.toStringTag;
    // A receiver the unit below converted, handed to the native in its place.
    var __amNone = {}, __amSelf = __amNone;
    var __amOriginals = new WeakMap();
    function __amQuietText(o, k) {
        if (__amCall(__amLookupGetter, o, k) !== undefined) return 0;
        var v = o[k];
        return typeof v === 'string' ? v.length : 0;
    }
    function __amSymbolText(v) {
        try { var d = __amCall(__amDescGet, v); return d === undefined ? 0 : d.length; } catch (e) { return 0; }
    }
    function __amReceiverText(v) {
        if (v === null || v === undefined || typeof v === 'symbol') return 0;
        var s = __amText(v);
        __amSelf = s;
        return s.length;
    }
    // The argument a native converts to a string, converted here once.
    function __amArgText(args, i) {
        if (args.length <= i || typeof args[i] === 'symbol') return 0;
        var s = args[i] = __amText(args[i]);
        return s.length;
    }
    // The view constructors of the engine; any other one a view static is called on makes an
    // object of the contract's own, with whatever room it was given.
    var __amViewCtors = __amNullArray(), __amViewNames = ${JSON.stringify(TYPED.split(' '))};
    for (__ami = 0; __ami < __amViewNames.length; __ami++) __amViewCtors[__ami] = globalThis[__amViewNames[__ami]];
    function __amGuestView(C) {
        for (var i = 0; i < __amViewCtors.length; i++) if (C === __amViewCtors[i]) return 0;
        return __amIsCtor(C) ? ${CONSTRUCT_GAS} : 0;
    }
    // A view or buffer method makes its result with the constructor its receiver names. That
    // is the engine's own while nothing on the way to it is the contract's: no constructor on
    // the receiver, an engine prototype under it, and no species put on a constructor. The
    // name is not read here, since reading it can run contract code.
    var __amSpeciesKey = Symbol.species, __amTypedBase = __getProto(Uint8Array), __amBufCtor = ArrayBuffer;
    var __amTypedSpecies = __getOwnDesc(__amTypedBase, __amSpeciesKey).get, __amBufSpecies = __getOwnDesc(ArrayBuffer, __amSpeciesKey).get;
    function __amGetterIs(o, k, get) { var d = __getOwnDesc(o, k); return d !== undefined && d.get === get; }
    function __amNames(o, C) { var d = __getOwnDesc(o, 'constructor'); return d !== undefined && d.value === C; }
    function __amGuestSpecies(o) {
        if (!__amIsObj(o)) return 0;
        if (__getOwnDesc(o, 'constructor') !== undefined) return ${CONSTRUCT_GAS};
        var p = __getProto(o);
        if (p === __amBufCtor.prototype) return __amNames(p, __amBufCtor) && __amGetterIs(__amBufCtor, __amSpeciesKey, __amBufSpecies) ? 0 : ${CONSTRUCT_GAS};
        for (var i = 0; i < __amViewCtors.length; i++) {
            var C = __amViewCtors[i];
            if (p === C.prototype) return __amNames(p, C) && __getOwnDesc(C, __amSpeciesKey) === undefined && __getProto(C) === __amTypedBase &&
                __amGetterIs(__amTypedBase, __amSpeciesKey, __amTypedSpecies) ? 0 : ${CONSTRUCT_GAS};
        }
        return ${CONSTRUCT_GAS};
    }
    // Units: the count a linear entry multiplies by its k.
    var __amMeasure = {
${WORK_UNITS}        // These read no argument, so the native gets none.
        receiver: function(self, args) { args.length = 0; return __amReceiverText(self); },
        self: function(self) { if (__amIsObj(self)) __amReceiverText(self); return 0; },
        html: function(self, args) {
            var n = __amReceiverText(self), s = __amSelf;
            if (s !== __amNone && args.length > 0) { __amSelf = __amNone; n += 6 * __amArgText(args, 0); __amSelf = s; }
            return n;
        },
        argument: function(self, args) { return __amArgText(args, 0); },
        // A walk of the receiver that a native callback would leave unpaid.
        walk: function(self, args) {
            if (args.length > 0) args[0] = __amStepped(args[0], __amReadLength(self));
            return 0;
        },
        items: function(self, args) { return __amGuestView(self) + __amTypedFrom(args); },
        guestView: function(self) { return __amGuestView(self); },
        count: function(self, args) { return args.length; },
        // String(value): the text of a symbol; any other text its conversion paid for.
        text: function(self, args) { return typeof args[0] === 'symbol' ? __amSymbolText(args[0]) : 0; },
        symbol: function(self) { return __amSymbolText(self); },
        // Digits of a safe integer in base 2, or the longest fraction any base can print.
        radix: function(self, args) {
            if (args[0] === undefined || args[0] === 10) return 0;
            var v = self;
            if (typeof v !== 'number') { try { v = __amCall(__amNumValueOf, v); } catch (e) { return 0; } }
            return v % 1 === 0 && v <= 9007199254740992 && v >= -9007199254740992 ? 16 : 280;
        },
        bytes: function(self) { try { return __amCall(__amByteLen, self); } catch (e) { return 0; } },
        guestBytes: function(self) { try { return __amGuestSpecies(self) + __amCall(__amByteLen, self); } catch (e) { return 0; } },
        guestBuffer: function(self) { try { return __amGuestSpecies(self) + __amCall(__amBufLen, self); } catch (e) { return 0; } },
        species: function(self) { return __amGuestSpecies(self); },
        bound: function(self, args) {
            return args.length > 1 ? args.length - 1 : 0;
        },
        ownKeys: function(self, args) {
            var o = args[0];
            if (!__amIsObj(o) || (__amIsView && __amIsView(o))) return 0;
            if (__isArray(o)) return ${SLOT} * o.length;
            var v = __amVirtualKeys(o);
            if (v > 0) __gas(${KEY_GAS} * v);
            return ${KEY_GAS} * (__ownNames(o).length + __ownSyms(o).length - v);
        },
        // An indexed accessor turns the receiver's elements into a dictionary.
        accessor: function(self, args) {
            if (!__amIsObj(self)) return 0;
            // Converted before the elements are counted, where the native would convert it.
            if (typeof args[1] === 'function') args[0] = __amKeyOf(args[0]);
            if (!__amIsObj(args[0])) { if (__amIndex(args[0]) < 0) return 0; __amIndexGrow(self, args[0]); }
            else __amLiteralKey(args[0]);
            return 2 * __amElementCount(self);
        },
        tag: function(self) { return self === null || self === undefined ? 0 : __amQuietText(self, __amTagSym); },
        errorText: function(self) {
            return __amIsObj(self) ? __amQuietText(self, 'name') + __amQuietText(self, 'message') : 0;
        },
    };
    // Charges only the result can size: a fresh pair, an arguments object read out of a
    // descriptor, and text the native joins from a name, a message or a tag, whichever way
    // it was answered. The joined text is one small node until a later read copies it.
    var __amPosts = {
        pair: function(r) {
            if (!r.done && __isArray(r.value) && r.value.length === 2) __gas(${PAIR_GAS});
            return r;
        },
        argumentsOf: function(d) { if (d) __amArgumentsPrice(d.value); return d; },
        argumentsIn: function(ds) {
            var d = __getOwnDesc(ds, 'arguments');
            if (d && __amIsObj(d.value)) __amArgumentsPrice(d.value.value);
            return ds;
        },
        tag: function(r, self) {
            __gas(r.length);
            return r;
        },
        boundName: function(r) {
            var d = __getOwnDesc(r, 'name');
            if (d) { __gas(__amText(d.value).length); __defProp(r, 'name', d); }
            return r;
        },
        errorText: function(r, self) {
            __gas(r.length);
            return r;
        },
    };
    function __amShape(w, native) {
        __defProp(w, 'length', __getOwnDesc(native, 'length'));
        __defProp(w, 'name', __getOwnDesc(native, 'name'));
        __amCall(__amRawWeakSet || __amOriginalSet, __amOriginals, w, __amOriginalOf(native));
        return w;
    }
    var __amOriginalSet = WeakMap.prototype.set;
    function __amOriginalOf(f) { return typeof f === 'function' ? __amCall(__amHighGet, __amOriginals, f) || f : f; }
    // The keys of a function the harness copies while it installs, which no contract pays for.
    function __amStaticKeys(f) {
        var out = __ownNames(f), syms = __ownSyms(f);
        for (var i = 0; i < syms.length; i++) out[out.length] = syms[i];
        return out;
    }
    // held keeps the argument hold of the native stack rule for a native that calls
    // contract code back.
    function __amPriced(native, gas, k, unit, post, held, numbers) {
        return __amShape({ priced() {
            'use strict';
            var self = this, args = arguments, n = gas;
            if (unit !== null) {
                n += k * unit(self, args);
                if (__amSelf !== __amNone) { self = __amSelf; __amSelf = __amNone; }
            }
            if (n > 0) __gas(n);
            if (numbers > 0) { ${NUMBER_STEPS} }
            var r = args.length === 0 ? __amCall(native, self) : (held ? __amApply : __amRawApply)(native, self, args);
            return post === null ? r : post(r, self);
        } }.priced, native);
    }
    function __amLockStatics(f) {
        if (typeof f !== 'function') return;
        var names = __ownNames(f);
        for (var i = 0; i < names.length; i++) {
            var d = names[i] === 'name' || names[i] === 'length' ? undefined : __getOwnDesc(f, names[i]);
            if (d && d.writable === false && d.configurable) __defProp(f, names[i], { configurable: false });
        }
    }
    function __amPriceAt(holder, key, mode, gas, k, unit, post, held, aliases, numbers) {
        if (!__amIsObj(holder)) return;
        var d = __getOwnDesc(holder, key);
        if (!d) return;
        var native = mode === 0 ? d.value : (mode === 1 ? d.get : d.set);
        if (typeof native !== 'function') return;
        if (!(d.configurable || d.writable)) throw new __amTypeError('allocation price not installed: ' + __String(key));
        var w = __amPriced(native, gas, k, unit, post, held, numbers);
        if (mode === 0) d.value = w; else if (mode === 1) d.get = w; else d.set = w;
        __defProp(holder, key, d);
        for (var i = 0; i < aliases.length; i++) {
            var a = __getOwnDesc(holder, aliases[i]);
            if (a && a.value === native) { a.value = w; __defProp(holder, aliases[i], a); }
        }
    }
    // Object, String and Symbol, called or constructed. The original stays the owner of
    // the prototype and every static is copied by descriptor.
    function __amPriceCtor(name, gas, unit, numbers) {
        var native = globalThis[name], proto = native.prototype;
        var w = function(value) {
            'use strict';
            if (gas > 0) __gas(gas + (unit === null ? 0 : unit(undefined, arguments)));
            __amNumbers(arguments, numbers);
            if (new.target === undefined) return __amRawApply(native, undefined, arguments);
            var own = new.target === w, r = arguments.length === 0 || (!own && native === __amObject) ? new native() : __amConstruct(native, arguments);
            if (!own && __amIsObj(new.target.prototype)) __setProto(r, new.target.prototype);
            return r;
        };
        __setProto(w, __getProto(native));
        var keys = __amStaticKeys(native), i;
        for (i = 0; i < keys.length; i++) if (keys[i] !== 'prototype') __defProp(w, keys[i], __getOwnDesc(native, keys[i]));
        __defProp(w, 'prototype', { value: proto, writable: false });
        __amCall(__amRawWeakSet || __amOriginalSet, __amOriginals, w, native);
        var links = [globalThis, name, proto, 'constructor', __getProto(globalThis), 'constructor'];
        for (i = 0; i < links.length; i += 2) {
            var d = links[i] ? __getOwnDesc(links[i], links[i + 1]) : undefined;
            if (d && d.value === native && (d.configurable || d.writable)) { d.value = w; __defProp(links[i], links[i + 1], d); }
        }
    }
    // Function.prototype.toString reads the text of the function a wrapper stands for.
    var __amFnText = __amFnProto.toString;
    __defProp(__amFnProto, 'toString', { value: __amShape({ priced() {
        'use strict';
        __gas(${PRICE_TABLE.get('Function.prototype.toString').gas});
        return __amCall(__amFnText, __amOriginalOf(this));
    } }.priced, __amFnText), writable: true, configurable: true, enumerable: false });
    if (typeof __amArrayNative.fromAsync === 'function') __defProp(__amArrayWrapper, 'fromAsync', { value: __amShape({ priced() {
        'use strict';
        throw new __amTypeError('Array.fromAsync is not available');
    } }.priced, __amArrayNative.fromAsync), writable: true, configurable: true, enumerable: false });
    __amLikeFirst();
${installLines()}
    // Number.parseInt is the global one.
    __defProp(globalThis.Number, 'parseInt', { value: globalThis.parseInt });
    // Refused rows are replaced before the locks, which would make them permanent. Each
    // row gets its own thrower with the name and length of the function it replaces.
    function __amDeny(holder, key) {
        var d = __amIsObj(holder) ? __getOwnDesc(holder, key) : undefined;
        if (!d || typeof d.value !== 'function') return;
        if (!(d.configurable || d.writable)) throw new __amTypeError('allocation meter: built-in not removable: ' + __String(key));
        d.value = __amShape({ denied() {
            'use strict';
            throw new __amTypeError('this built-in function is not available');
        } }.denied, d.value);
        __defProp(holder, key, d);
    }
${denyLines()}
    // Locks are applied before Object, String and Symbol copy their statics. A static
    // another constructor wrapper copied while its lock was only recorded is locked here.
    __defProp(__amObject, 'create', { configurable: false });
    __amApplyLocks();
    // A replaced call would be handed the natives harness code calls through it.
    __defProp(__amFnProto, 'call', { writable: false, configurable: false });
    if (__getOwnDesc(__amFnProto, 'bind').writable === false) __defProp(__amFnProto, 'bind', { configurable: false });
    var __amGlobalNames = __ownNames(globalThis);
    for (__ami = 0; __ami < __amGlobalNames.length; __ami++) __amLockStatics(globalThis[__amGlobalNames[__ami]]);
    __amPriceCtor('Symbol', ${PRICE_TABLE.get('globalThis.Symbol').gas}, null, 0);
    __amPriceCtor('String', ${PRICE_TABLE.get('globalThis.String').gas}, __amMeasure.text, 0);
    __amPriceCtor('Object', ${PRICE_TABLE.get('globalThis.Object').gas}, null, 0);
    // A view of a buffer: where it starts and how long it is.
    __amPriceCtor('DataView', 0, null, 6);
    // The iterator nexts and the set keys other harness code compares against.
    for (__ami = 0; __ami < __amIterProtos.length; __ami++)
        __amPricedNexts[__ami] = __getOwnDesc(__amIterProtos[__ami], 'next').value;
    __amPricedValues = __amArrProto.values;
    __amPlainMakers = [__amPricedValues, __getOwnDesc(Map.prototype, __amIterSym).value,
        __getOwnDesc(Set.prototype, __amIterSym).value, __getOwnDesc(__getProto(''), __amIterSym).value];
    if (typeof __pemSetProto !== 'undefined') __pemSetKeys = __pemSetProto.keys;
    __amReady = true;
    // ----- end allocation meter price table -----
`;

module.exports = { WRAPPER_HELPERS, ALLOWED_BUILTINS: ALLOWED };
