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
 * XChain VM: charged copies for the armed harness
 *
 * The makers of every array and object harness code builds from contract data.
 * Helper block of the allocation meter rule (../allocation_meter.js):
 *   - __amCopy makes an array or object that takes a source's slots or keys. It is
 *     paid before it exists, by the highest index the keys name and never by how
 *     many keys there are, because an element store covers the gaps between them;
 *   - __amPut appends one paid slot, for a list whose size only its walk can tell;
 *   - __amScratch and __amNullArray make harness lists with no prototype, so an
 *     accessor a contract defines on Array.prototype cannot answer for a slot;
 *   - __amStore writes as sloppy contract code does: a refused store is silent.
 * A source test (test/security/allocation_meter/harness_copies.test.js) fails on any
 * other growing literal, spread or listing in the armed harness it does not name.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { ALLOCATION_SLOT_GAS: SLOT, PROPERTY_GAS: PROPERTY } = require('../../../metering/allocation_costs.js');

const COPY_HELPERS = `    // ----- allocation meter: charged copies -----
    function __amCopy(isArr, keys, n) {
        __amAllocGas(isArr ? ${SLOT} * n : ${PROPERTY} * n + ${SLOT} * __amIndexSlots(keys));
        return isArr ? __amNullArray() : { __proto__: null };
    }
    function __amPut(list, v) { __amSlots(1); __amDefine(list, list.length, v); }
    function __amPop(list) {
        var n = list.length - 1, v = list[n];
        list.length = n;
        return v;
    }
    function __amNullArray() { var a = []; __setProto(a, null); return a; }
    function __amScratch(first) { var a = [first]; __setProto(a, null); return a; }
    // One index key stored in a fresh keyed object opens at most the sparse limit.
    function __amKeySlots(k) { var i = __amIndex(k); if (i >= 0) __amSlots(i < 1025 ? i + 1 : 1025); }
    // Listing an object's keys makes a string for each index key.
    function __amKeyStrings(keys) {
        var n = 0;
        for (var i = 0; i < keys.length; i++) if (__amIndex(keys[i]) >= 0) n++;
        __amSlots(n);
    }
    // Constructs with the arguments given, reading them by index: a spread would run
    // the array iterator, which a contract can replace after the charge was made.
    function __amConstruct(C, args) {
        var n = args.length;
        return n === 0 ? new C() : (n === 1 ? new C(args[0]) : (n === 2 ? new C(args[0], args[1]) : new C(args[0], args[1], args[2])));
    }
    // A property descriptor with no prototype, so a field it lacks reads undefined.
    function __amOwnDesc(o, k) {
        var d = __amRawOwnDesc(o, k);
        if (d !== undefined) __setProto(d, null);
        return d;
    }
    function __amStore(o, k, v) {
        if (o === null || o === undefined) o[k] = v;
        else if (__amIsObj(o)) __amReflectSet(o, k, v);
        else __amReflectSet(__amObject(o), k, v, o);
    }
    // ----- end allocation meter charged copies -----
`;

module.exports = { COPY_HELPERS };
