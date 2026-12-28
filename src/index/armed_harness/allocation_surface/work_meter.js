/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * This file is part of XChain Platform. Licensed under the GNU Affero
 * General Public License v3.0 or later; see LICENSE.md. A commercial
 * license (without AGPL source-disclosure terms) is available -
 * contact legal@dankest.llc.
 *
 **********************************************************************
 * XChain VM: native work that makes nothing
 *
 * Helper block of the allocation meter rule (../allocation_meter.js). Some natives run
 * longer the larger their input is and return a number or a boolean, so a price on what
 * they make misses them. Each pays here for the steps it can take, counted before it runs:
 *   - a comparison of two strings: the characters it can read;
 *   - a text search: every start times the length of what is looked for, which is what the
 *     engine's scan costs on the worst text;
 *   - a sort without a comparison function: each comparison it makes of long strings, or of
 *     objects, whose text is only known when it is asked for;
 *   - a Map or Set lookup: the longest bucket there can be, and the key it compares;
 *   - a remainder whose quotient is past the safe integers: a fixed price;
 *   - a walk up a prototype chain: nothing, because a chain has a longest length;
 *   - the host math that works until its last digit is certain: a fixed price each;
 *   - a TypeError the engine words: the text it reads again to name what failed.
 * Steps that do not fill a gas are carried to the next charge of the same execution, so
 * many small ones pay what one large one does.
 ********************************************************************/
// @ts-nocheck
'use strict';

const {
    WORK_PER_GAS, LOOKUP_WORK, BUCKET_WORK, ENTRY_WORK, SEARCH_STOP_WORK, REMAINDER_WORK, SORT_FREE_CHARS, CHAIN_MAX,
    CHAIN_MOVES_MAX, MATH_WORK_GAS,
} = require('../../../metering/allocation_costs.js');

const TEXT_WORK = `    // ----- allocation meter: native work -----
    var __amWorkLeft = 0;
    function __amWork(n) {
        n += __amWorkLeft;
        __amWorkLeft = n % ${WORK_PER_GAS};
        if (n >= ${WORK_PER_GAS}) __gas((n - __amWorkLeft) / ${WORK_PER_GAS});
    }
    // Two strings of one length are compared to their end; any others are not compared.
    function __amSameText(a, b) {
        if (typeof a === 'string' && typeof b === 'string' && a.length === b.length) __amWork(a.length);
    }
    // The engine takes a remainder a few bits of the quotient at a time, so a huge one is slow.
    function __amRemainder(a, b) {
        var q = a / b;
        if (q > 9007199254740992 || q < -9007199254740992) __amWork(${REMAINDER_WORK});
    }
    function __amScan(n, m) { if (m > 0 && m <= n) __amWork((n - m + 1) * m + ${SEARCH_STOP_WORK} * n); }
    // The receiver and the text looked for, each converted once in the native order. The
    // ones that refuse a RegExp ask for its mark first.
    function __amSearched(self, args, refuses) {
        __amReceiverText(self);
        var s = __amSelf;
        if (s === __amNone || args.length === 0) return -1;
        __amSelf = __amNone;
        if (refuses && __amIsObj(args[0]) && args[0][__amMatchSym]) throw new __amTypeError('First argument must not be a regular expression');
        if (typeof args[0] !== 'symbol') args[0] = __amText(args[0]);
        __amSelf = s;
        return typeof args[0] === 'string' ? args[0].length : -1;
    }
    function __amSearchFrom(self, args, refuses) {
        var m = __amSearched(self, args, refuses), n = m < 0 ? 0 : __amSelf.length, from = args[1];
        if (typeof from === 'number' && from > 0) n = from < n ? n - from + 1 : 0;
        __amScan(n, m);
        return 0;
    }
    function __amSearchBack(self, args) {
        var m = __amSearched(self, args, false), n = m < 0 ? 0 : __amSelf.length, from = args[1];
        if (typeof from === 'number' && from >= 0 && from + m < n) n = from + m;
        __amScan(n, m);
        return 0;
    }
    function __amSearchEnd(self, args) {
        var m = __amSearched(self, args, true);
        if (m > 0 && m <= __amSelf.length) __amWork(m);
        return 0;
    }
    // A string looked for in a list is compared with every string of its length. A length only
    // contract code could answer is read once, and the native gets it from a stand-in.
    function __amListSearch(self, args) {
        var x = args[0], n = typeof x === 'string' ? __amReadLength(self) : 0;
        if (n < 0) { n = __amPaidLength(self.length); __amSelf = { __proto__: self, length: n }; }
        if (n > 0) __amWork(n * x.length);
        return 0;
    }
`;

const ORDER_WORK = `    // The order a sort without a comparison function uses, each comparison paid.
    function __amTextOrder(a, b) {
        'use strict';
        a = __amText(a); b = __amText(b);
        __amWork(a.length < b.length ? a.length : b.length);
        return a < b ? -1 : (b < a ? 1 : 0);
    }
    // The comparison function to sort with: the contract's own, or the paid order where an
    // element is a long string or anything but a value the list holds as it is.
    function __amOrder(list, compare) {
        if (compare !== undefined) return compare;
        for (var i = 0; i < list.length; i++) {
            var d = __amRawOwnDesc(list, i), v = d && d.value;
            if (!d || d.get || d.set || (typeof v === 'string' ? v.length > ${SORT_FREE_CHARS} : __amIsObj(v))) return __amTextOrder;
        }
        return undefined;
    }
    // The entries of a Map or a Set, by the size reader of the one it should be.
    function __amHeldSize(c, size) { try { return __amCall(size, c); } catch (e) { return 0; } }
    // One lookup: its bucket can hold every entry, and its key is compared with the one found.
    function __amLookup(c, k, size) {
        __amWork(${LOOKUP_WORK} + ${BUCKET_WORK} * __amHeldSize(c, size) + (typeof k === 'string' ? k.length : 0));
        return 0;
    }
`;

const WALK_WORK = `    // A walk pays for its entries, and a native callback of a long one a gas a step.
    function __amWalkEntries(c, args, size) {
        var n = __amHeldSize(c, size);
        __amWork(${ENTRY_WORK} * n);
        if (args.length > 0) args[0] = __amStepped(args[0], n);
        return 0;
    }
    // Host math whose steps its input decides.
    function __amWorked(n, f) {
        return function() { __gas(n); return __amRawApply(f, undefined, arguments); };
    }
`;

const MATH_EDITS = Object.keys(MATH_WORK_GAS).map((name) => {
    const line = (name + ':').padEnd(10) + 'wrap(globalThis.__math_' + name + ')';
    return [line, (name + ':').padEnd(10) + '__amWorked(' + MATH_WORK_GAS[name] + ', wrap(globalThis.__math_' + name + '))'];
});

const CHAIN_WORK = `    // A prototype chain is walked by reads, in, instanceof and for-in, so each has a longest
    // length: no object may be given a prototype whose own chain is past it. Moving an object
    // that exists to another prototype can join two chains, so those links are counted for the
    // whole execution. Anything that makes an object finds its prototype already checked.
    var __amMoved = 0, __amErrorGas = 0, __amEngineTypeError = TypeError.prototype;
    function __amChainLength(p) {
        var n = 0;
        while (p !== null && p !== undefined && n <= ${CHAIN_MAX}) { p = __getProto(p); n++; }
        return n;
    }
    function __amLinkTo(p) {
        var n = __amIsObj(p) ? __amChainLength(p) : 0;
        if (n > ${CHAIN_MAX}) throw new __amTypeError('prototype chain is too long');
        return n;
    }
    function __amMoveTo(o, p) {
        if (!__amIsObj(o) || !__amIsObj(p) || __getProto(o) === p) return;
        __amMoved += __amLinkTo(p);
        if (__amMoved > ${CHAIN_MOVES_MAX}) throw new __amTypeError('too many prototype changes');
    }
    // The class another one extends: its own chain, and the one its instances take.
    function __amParentClass(C) {
        if (typeof C !== 'function') return C;
        var d = __getOwnDesc(C, 'prototype');
        if (!d && __amCall(__amLookupGetter, C, 'prototype') === undefined) d = { value: C.prototype };
        if (!d || !__amCall(__hasOwn, d, 'value')) throw new __amTypeError('prototype of a class to extend must be a plain property');
        __amLinkTo(C); __amLinkTo(d.value);
        return C;
    }
    // Operation codes of this part: 'l' a prototype named in a literal, 'x' a class to extend,
    // and 'e' the price of an engine TypeError, set once ahead of every contract statement.
    function __amWorkOp(op, a) {
        if (op === 'x') return __amParentClass(a);
        if (op === 'l') { __amLinkTo(a); return a; }
        if (__amErrorGas === 0) __amErrorGas = a;
    }
    // The first time an error the engine made leaves contract code.
    function __amEngineError(e) {
        if (__amErrorGas > 0 && __getProto(e) === __amEngineTypeError) __gas(__amErrorGas);
    }
    // ----- end allocation meter native work -----
`;

const WORK_HELPERS = TEXT_WORK + ORDER_WORK + WALK_WORK + CHAIN_WORK;

// Units of the price table that take their charge themselves and add nothing to the entry's.
const WORK_UNITS = `        find: function(self, args) { return __amSearchFrom(self, args, false); },
        findPart: function(self, args) { return __amSearchFrom(self, args, true); },
        findBack: function(self, args) { return __amSearchBack(self, args); },
        findEnd: function(self, args) { return __amSearchEnd(self, args); },
        findItem: function(self, args) { return __amListSearch(self, args); },
        same: function(self, args) { __amSameText(args[0], args[1]); return 0; },
        lookupMap: function(self, args) { return __amLookup(self, args[0], __amMapSize); },
        lookupSet: function(self, args) { return __amLookup(self, args[0], __amSetSizeGet); },
        link: function(self, args) { __amLinkTo(args[0]); return 0; },
        move: function(self, args) { __amMoveTo(args[0], args[1]); return 0; },
        moveSelf: function(self, args) { __amMoveTo(self, args[0]); return 0; },
        entriesMap: function(self, args) { return __amWalkEntries(self, args, __amMapSize); },
        entriesSet: function(self, args) { return __amWalkEntries(self, args, __amSetSizeGet); },
`;

module.exports = { WORK_HELPERS, WORK_UNITS, MATH_EDITS };
