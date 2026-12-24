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
 * Harness pass for the native depth rule
 *
 * The last step of deriving a harness the rule is part of (../select.js), after
 * the allocation meter's strict pass. It rewrites the finished text on the same
 * lines, because both halves hold for every line whichever rule wrote it:
 *   - captured primitives: harness closures shadow the globals they read, call
 *     natives through captured call and apply, read characters through a captured
 *     charCodeAt, build constructor arguments without the array iterator, and
 *     keep their own lists and descriptors without a prototype;
 *   - one depth budget: __pHeld counts the builtin wrappers running now
 *     (wrapper_holds.js) beside the contract frame units in __stackDepth. Every
 *     native walk is measured against what is left before it starts.
 * A listed text that matches nothing throws, so a change elsewhere cannot drop
 * a rewrite silently. The rule arms beside the host-call bounds, stringify
 * re-entry, allocation meter and native stack rules, which select.js switches on
 * with it.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { MAX_STRUCTURE_DEPTH, DEPTH_MARK } = require('./limits.js');
const { SHADOWED, PROLOGUE, HELPERS } = require('./harness_helpers.js');
const { holdWrappers } = require('./wrapper_holds.js');
const { REWRITES: SYNTAX_REWRITES } = require('./syntax_steps.js');

const MARK = JSON.stringify(DEPTH_MARK);
const FAULT = '{ __stackPoison = true; throw __stackError(); }';

const REWRITES = [
    // wrap(): a private argument list, and the depth fault for the host's mark.
    ['jsonArgs; __hostArgDepthAllowance = 1;', 'jsonArgs; __pSetProto(argList, null); __hostArgDepthAllowance = 1;'],
    ['if (jsonResult === undefined || jsonResult === null) return jsonResult;',
        'if (jsonResult === undefined || jsonResult === null) return jsonResult; if (jsonResult === ' + MARK + ') __pFault();'],
    // The guards run whatever the older gates say, against the shared budget.
    ['(__meterUpgradeOn && __NR_DEPTH_LIMIT > 0)', '(__NR_DEPTH_LIMIT > 0)'],
    ['var __jsonHookGuardOn = (__nrGuardOn &&', 'var __jsonHookGuardOn = __nrGuardOn || (__nrGuardOn &&'],
    ['if (d > limit) ' + FAULT, 'if (d > limit || __pOver(d)) ' + FAULT],
    ['if (depth > __NR_DEPTH_LIMIT) ' + FAULT, 'if (depth > __NR_DEPTH_LIMIT || __pOver(depth)) ' + FAULT],
    ['if (fi + 1 > depthLimit) ' + FAULT, 'if (fi + 1 > depthLimit || __pOver(fi + 1)) ' + FAULT],
    ['__stackDepth + u > __NR_DEPTH_LIMIT) __nstFault(); }', '__stackDepth + u > __NR_DEPTH_LIMIT) __nstFault(); if (__pOver(u)) __nstFault(); }'],
    ['text.charCodeAt(', '__pCharCode(text, '],
    // Builtins are held before the harness records the ones it compares by identity, and
    // call before it is locked.
    ['    // The iterator nexts and the set keys other harness code compares against.\n',
        "    __pHoldBuiltins(); if (typeof __pemSetProto !== 'undefined') __pemSetHas = __pemSetProto.has;\n"],
    ["__defProp(__amFnProto, 'call', {", "__pHoldAt(__amFnProto, 'call'); __defProp(__amFnProto, 'call', {"],
    // The reviver walk keeps a stack of its own; it stops at the limit every other walk has.
    ['stack[top] = __amReviveFrame(f.val, k);',
        'stack[top] = __amReviveFrame(f.val, k); if (top >= ' + MAX_STRUCTURE_DEPTH + ' && __amIsObj(stack[top].val)) __pFault();'],
    // JSON.stringify converts space before it resolves and measures the value.
    ['var allowance = __hostArgDepthAllowance; __hostArgDepthAllowance = 0;',
        'var allowance = __hostArgDepthAllowance; __hostArgDepthAllowance = 0; var space = __pSpace(arguments[2]);'],
    ['__rsfForwardList, arguments[2])', '__rsfForwardList, space)'],
    ['copy, list, arguments[2])', 'copy, list, space)'],
    // The Map a contract sees is a wrapper with statics of its own, not the shadowed native.
    ['__amGroupBy(Map);', '__amGroupBy(globalThis.Map);'],
    ['holder === __amMap, items', 'holder !== Object, items'],
    // flat walks in harness code, under the same limit as the native walks.
    ['if (++top > high) {', 'if (top + 2 > ' + MAX_STRUCTURE_DEPTH + ' || __pOver(top + 2)) __pFault(); if (++top > high) {'],
    // bind: count the links of a bound function.
    ['var r = __nstApplyN(__nstBindN, this, arguments);',
        'var links = typeof this === "function" ? __pBindLink(this) : 1; var r = __nstApplyN(__nstBindN, this, arguments); __pLinksSet(__pLinks, r, links);'],
    // Lists the engine or a native reads, and lists indexed by the harness.
    ...SYNTAX_REWRITES,
    ['if (mode === 1) __nstHold(r.length, id); return r;', 'if (mode === 1) { __nstHold(r.length, id); __pSpread(r); } return r;'],
    ["__defProp(receiver, 'length', {\n", "__defProp(receiver, 'length', { __proto__: null,\n"],
];

// The number conversion rule's one-line wrapper, in the block form wrapper_holds.js can
// hold; a harness without that rule has none.
const NUMBER_WRAPPER = ['((value) => orig(__tnInput(value)), orig)', '((value) => { return orig(__tnInput(value)); }, orig)'];

const DOTTED = '([A-Za-z_$][\\w$]*(?:\\.[A-Za-z_$][\\w$]*)*)';
const CALLS = new RegExp(DOTTED + '\\.call\\(', 'g');
const APPLIES = new RegExp(DOTTED + '\\.apply\\(', 'g');
const NEWS = new RegExp('new ' + DOTTED + '\\(\\.\\.\\.(arguments|args)\\)', 'g');
const SPREAD_CALLS = /\borig\(\.\.\.args\)/g;
const DESCRIPTORS = /(__defProp\([^{}\n]*, )\{ value:/g;

function rewriteAll(text) {
    return REWRITES.reduce((t, [from, to]) => {
        const parts = t.split(from);
        if (parts.length === 1) throw new Error('xchain-vm: native depth pass matched nothing: ' + from.trim());
        return parts.join(to);
    }, text);
}

const OPENING = "\n(function() { 'use strict';";
const CLOSING = '})();\n';

function nativeDepthPass(source) {
    if (!source.startsWith(OPENING) || !source.endsWith(CLOSING)) throw new Error('xchain-vm: native depth pass found no harness closure');
    const body = rewriteAll(source.slice(OPENING.length, -CLOSING.length).replace(CALLS, '__pCallN($1, '))
        .replace(APPLIES, '__pEff($1, ').replace(NEWS, '__pNew($1, $2)').replace(SPREAD_CALLS, '__pEff(orig, undefined, args)')
        .replace(...NUMBER_WRAPPER).replace(DESCRIPTORS, '$1{ __proto__: null, value:');
    return OPENING + ' ' + PROLOGUE + holdWrappers('(function() {' + body + '})').slice(13, -2) + HELPERS + CLOSING;
}

module.exports = { nativeDepthPass, SHADOWED, REWRITES, NUMBER_WRAPPER };
