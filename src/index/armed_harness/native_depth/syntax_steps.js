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
 * Harness steps of the syntax the native depth rule counts
 *
 * The metering transform (metering/native_depth_syntax.js) hands three forms to
 * __arrspread with a mode above 2:
 *   3  the argument list a derived class without a constructor passes on: paid
 *      as an arguments object and a copy, held against the frame budget until the
 *      constructor returns;
 *   4  x instanceof C;
 *   5  the holder of a call through a run-time key, 6 the key itself;
 *   7  such a key alone, where its holder cannot be handed over.
 *
 * instanceof recurses in the engine once for each link of a bound function, and
 * so does the engine's own hasInstance whoever calls it. That function sits on
 * Function.prototype where it can be neither replaced nor wrapped, so a contract
 * never gets it: every read that could yield it (a run-time key, a descriptor)
 * yields __pWithinHeld, which counts the walk like the operator. Where only the
 * key is in reach (an optional chain, a pattern, a template tag) the read ends in
 * the depth fault. A walk holds a level for each of its links and one more, and
 * pays a gas for each link.
 ********************************************************************/
'use strict';

const { ALLOCATION_BASE_GAS: BASE, ALLOCATION_SLOT_GAS: SLOT } = require('../../../metering/allocation_costs.js');

const STEPS = `
    // ----- native depth rule: counted syntax -----
    var __pWithinKey = Symbol.hasInstance;
    function __pWalk(x, C, direct) {
        var links = typeof C === 'function' ? (__pLinksGet(__pLinks, C) || 0) : 0;
        var took = links + 1;
        __pEnter(took);
        try {
            if (links > 0) __gas(links);
            return direct ? __pCallN(__pWithin, C, x) : x instanceof C;
        } finally { __pHeld -= took; }
    }
    var __pWithinHeld = __amShape({ held(x) { return __pWalk(x, this, true); } }.held, __pWithin);
    function __pPublic(v) { return v === __pWithin ? __pWithinHeld : v; }
    function __pPublicKey(k) {
        if (__amIsObj(k)) k = __amKeyOf(k);
        if (k === __pWithinKey) __pFault();
        return k;
    }
    function __pPublicDesc(d) { if (d && d.value === __pWithin) d.value = __pWithinHeld; return d; }
    var __pKey;
    // The holder keeps its place as the receiver. A hasInstance is read here, once, and
    // called on the holder through an object that carries it.
    function __pHolder(o, k) {
        if (o !== null && o !== undefined && __amIsObj(k)) k = __amKeyOf(k);
        __pKey = k;
        if (k !== __pWithinKey || o === null || o === undefined) return o;
        var f = __pPublic(o[k]);
        __pKey = 'call';
        return { __proto__: null, call: typeof f !== 'function' ? f : function() { return __pRawApply(f, o, arguments); } };
    }
    function __pForward(list) {
        if (!__amIsArguments(list)) return list;
        var n = __amDataLength(list);
        __amArgumentsPrice(list);
        __gas(${BASE} + ${SLOT} * n);
        __nstHold(n, -1);
        return __pSteps(list);
    }
    function __pSyntax(value, mode, rest) {
        if (mode === 3) return __pForward(value);
        if (mode === 4) return __pWalk(value, rest, false);
        if (mode === 5) return __pHolder(value, rest);
        if (mode === 6) { var k = __pKey; __pKey = undefined; return k; }
        return __pPublicKey(value);
    }
    // ----- end counted syntax -----
`;

const REWRITES = [
    ['if (mode === 2) { __nstRelease(id); return segments; }',
        'if (mode === 2) { __nstRelease(id); return segments; } if (mode > 2) return __pSyntax(segments, mode, id);'],
    ["return k === 'arguments' ? __amArgumentsPrice(o[k]) : o[k];",
        "return k === 'arguments' ? __amArgumentsPrice(o[k]) : __pPublic(o[k]);"],
    ["if (k === 'arguments') __gas(", "if (k === __pWithinKey) __pFault(); if (k === 'arguments') __gas("],
    ['argumentsOf: function(d) { if (d)', 'argumentsOf: function(d) { __pPublicDesc(d); if (d)'],
    ['__amDefine(r, keys[i], d);', '__amDefine(r, keys[i], __pPublicDesc(d));'],
];

module.exports = { STEPS, REWRITES };
