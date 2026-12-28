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
 * Text the native depth rule adds to the harness
 *
 * PROLOGUE opens the closure: the captured primitives, and the globals the rest
 * of the harness reads, shadowed by the values they have before contract code.
 * HELPERS closes it. They are strict, so a callback's .caller shows a contract
 * none of them.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { MAX_NATIVE_LEVELS, MAX_BOUND_LINKS, FREE_LEVELS, ARGUMENTS_PER_LEVEL } = require('./limits.js');
const { STEPS } = require('./syntax_steps.js');

const SHADOWED = ['JSON', 'Math', 'Object', 'Array', 'String', 'Set', 'Map', 'Symbol', 'Error', 'TypeError'];

const PROLOGUE = 'var ' + SHADOWED.map((n) => n + ' = globalThis.' + n).join(', ') + '; ' +
    'var __pFnProto = Object.getPrototypeOf(function() {}), __pCallN = __pFnProto.call.bind(__pFnProto.call), ' +
    '__pBindN = __pFnProto.bind, __pRawCall = __pFnProto.call, __pUncurry = function(f) { return __pCallN(__pBindN, __pRawCall, f); }, ' +
    '__pEff = __pUncurry(__pFnProto.apply), __pRawApply = __pEff, __pTextOf = __pUncurry(__pFnProto.toString), ' +
    '__pFind = __pUncurry(String.prototype.indexOf), __pNames = Object.getOwnPropertyNames, __pSymbols = Object.getOwnPropertySymbols, ' +
    '__pHolds = new WeakMap(), __pWithin = __pFnProto[Symbol.hasInstance], __pCharCode = __pUncurry(String.prototype.charCodeAt), ' +
    '__pRawDefine = globalThis.__defineProperty, ' +
    '__pNumberOf = __pUncurry(Number.prototype.valueOf), __pStringOf = __pUncurry(String.prototype.valueOf), ' +
    '__pRawDesc = Object.getOwnPropertyDescriptor, __pSetProto = Object.setPrototypeOf, __pIterSym = Symbol.iterator, ' +
    '__pLinks = new WeakMap(), __pLinksGet = __pUncurry(WeakMap.prototype.get), __pLinksSet = __pUncurry(WeakMap.prototype.set), ' +
    '__pArrayText = Array.prototype.toString, __pObjectText = Object.prototype.toString, __pIterProto = Object.getPrototypeOf([][Symbol.iterator]()), __pHeld = 0;';

const HELPERS = `
    // ----- native depth rule -----
    // Whichever apply the rules above installed. It holds a level of its own for a contract;
    // a wrapper calling through it already holds one.
    var __pInstalled = __pUncurry(__pFnProto.apply);
    __pEff = function(f, self, args) {
        __pHeld -= 1;
        try { return __pInstalled(f, self, args); } finally { __pHeld += 1; }
    };
    var __pArrayProto = Array.prototype;
    var __pValues = __pArrayProto[__pIterSym], __pNext = __pIterProto.next;
    function __pFault() { __stackPoison = true; throw __stackError(); }
    function __pOver(n) { return __stackDepth + __pHeld + n > ${MAX_NATIVE_LEVELS}; }
    // Every wrapper pushes its arguments again for what it calls.
    function __pSlots(n) { n += ${ARGUMENTS_PER_LEVEL / 2}; return (n - n % ${ARGUMENTS_PER_LEVEL}) / ${ARGUMENTS_PER_LEVEL}; }
    function __pEnter(n) { if (__pOver(n)) __pFault(); __pHeld += n; }
    function __pBindLink(f) {
        // No contract holds the engine's hasInstance (syntax_steps.js); binding it stays refused.
        var n = (__pLinksGet(__pLinks, f) || 0) + 1;
        if (n > ${MAX_BOUND_LINKS} || f === __pWithin) __pFault();
        return n;
    }
    // An iterator over a harness list that reads nothing a contract can replace.
    function __pSteps(list) {
        var i = 0, steps = { __proto__: null };
        steps[__pIterSym] = function() { return steps; };
        steps.next = function() {
            return i < list.length ? { __proto__: null, done: false, value: list[i++] } : { __proto__: null, done: true, value: undefined };
        };
        return steps;
    }
    // The engine spreads this list into a call: with the array iterator replaced, it
    // carries its own, so the call gets the arguments that were counted.
    function __pSpread(list) {
        var values = __pRawDesc(__pArrayProto, __pIterSym), next = __pRawDesc(__pIterProto, 'next');
        if (values !== undefined && values.value === __pValues && next !== undefined && next.value === __pNext) return;
        __pRawDefine(list, __pIterSym, { __proto__: null, value: __pSteps(list)[__pIterSym] });
    }
    function __pNew(C, args) {
        switch (args.length) {
            case 0: return new C();
            case 1: return new C(args[0]);
            case 2: return new C(args[0], args[1]);
            case 3: return new C(args[0], args[1], args[2]);
        }
        return new C(...__pSteps(args));
    }
    // JSON.stringify's space, converted as the native converts a Number or String object.
    function __pSpace(v) {
        if (v === null || typeof v !== 'object') return v;
        try { __pNumberOf(v); } catch (e) {
            try { __pStringOf(v); } catch (e2) { return v; }
            return __String(v);
        }
        return +__tnInput(v);
    }
    // A builtin no rule wrapped is held too, and pays one gas when
    // builtins are running inside each other past FREE_LEVELS, so a chain whose links call
    // the next one twice ends on gas and not on the clock.
    function __pHold(native) {
        var w = __pLinksGet(__pHolds, native);
        if (w !== undefined) return w;
        w = __amShape({ held() {
            var took = 1 + __pSlots(arguments.length);
            __pEnter(took);
            try {
                if (__pHeld > ${FREE_LEVELS}) __gas(1);
                return __pRawApply(native, this, arguments);
            } finally { __pHeld -= took; }
        } }.held, native);
        __pLinksSet(__pHolds, native, w);
        return w;
    }
    // The array toString, step for step. A join the harness installed holds the level for
    // both, so nested arrays turned into text reach the structure limit.
    // The typed arrays share this function, so one wrapper stands for it everywhere.
    var __pHeldText;
    function __pHoldText(native) {
        return __pHeldText || (__pHeldText = __amShape({ held() {
            if (!__amIsObj(this)) return __pCallN(__pHold(native), this);
            var join;
            __pEnter(1);
            try {
                join = this.join;
                if (join !== __pJoin) {
                    if (__pHeld > ${FREE_LEVELS}) __gas(1);
                    return __pCallN(typeof join === 'function' ? join : __pObjectText, this);
                }
            } finally { __pHeld -= 1; }
            return __pCallN(join, this);
        } }.held, native));
    }
    function __pHoldAt(o, k) {
        var d = __pRawDesc(o, k), f = d === undefined ? undefined : d.value;
        // An iterator's own iterator only returns itself, and the harness knows it by identity.
        if (typeof f !== 'function' || f === __amBaseIter.value || !(d.configurable || d.writable)) return;
        if (__pRawDesc(f, 'prototype') !== undefined || __pFind(__pTextOf(f), '[native code]') < 0) return;
        __pSetProto(d, null);
        d.value = f === __pArrayText ? __pHoldText(f) : __pHold(f);
        __pRawDefine(o, k, d);
    }
    function __pHoldAll(o) {
        if (o === null || (typeof o !== 'object' && typeof o !== 'function')) return;
        var names = __pNames(o), symbols = __pSymbols(o), i;
        for (i = 0; i < names.length; i++) __pHoldAt(o, names[i]);
        for (i = 0; i < symbols.length; i++) __pHoldAt(o, symbols[i]);
    }
    var __pJoin;
    function __pHoldBuiltins() {
        __pJoin = Array.prototype.join;
        var names = __pNames(globalThis), i, d;
        for (i = 0; i < names.length; i++) {
            d = __pRawDesc(globalThis, names[i]).value;
            if (d === undefined || d === null || d === globalThis) continue;
            __pHoldAll(d);
            if (typeof d === 'function') __pHoldAll(d.prototype);
        }
        var inner = [__amIterProtos[0], __amIterProtos[1], __amIterProtos[2], __amIterProtos[3], __amHelperProto, __amValidProto,
            __amIterBase, __amTyped, __amTyped && __amTyped.prototype, __pFnProto];
        for (i = 0; i < inner.length; i++) __pHoldAll(inner[i]);
        __pHoldAll(globalThis);
    }
    // ----- end native depth rule -----
` + STEPS;

module.exports = { SHADOWED, PROLOGUE, HELPERS };
