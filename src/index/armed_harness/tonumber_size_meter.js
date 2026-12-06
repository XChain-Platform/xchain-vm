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
 * XChain VM: ToNumber size meter armed harness rule
 ********************************************************************/
// @ts-nocheck
'use strict';

const { HARNESS_SOURCE } = require('../runtime/harness_source.js');
const { deriveHarness } = require('./derivation.js');

const EDITS = [
    [
        '    var __meterCollectionMutator = function(nm, method) {',
        '    var __tnRawMap = Map, __tnRawMapSet = Map.prototype.set; var __meterCollectionMutator = function(nm, method) {',
    ],
    [
        '    var __lockMethod = function(obj, name, fn) {\n' +
        '        try { __defProp(obj, name, { value: fn, writable: false, configurable: false, enumerable: false }); } catch(e) {}\n' +
        '    };',
        "    var __lockMethod = function(obj, name, fn) { if (name === 'repeat' || name === 'padStart' || name === 'padEnd' || name === 'drop' || name === 'resize' || name === 'transfer' || name === 'transferToFixedLength') { var __tnOrig = fn; fn = function() { if (arguments.length) arguments[0] = __tnDefer(arguments[0]); return __tnOrig.apply(this, arguments); }; __defProp(fn, 'length', { value: __tnOrig.length }); __defProp(fn, 'name', { value: __tnOrig.name }); }\n" +
        '        try { __defProp(obj, name, { value: fn, writable: false, configurable: false, enumerable: false }); } catch(e) {}\n' +
        '    };',
    ],
    [
        '    var __allocGas = function(n) { var x = +n; if (x > 1) __gas(x); };',
        '    var __allocGas = function(n) { var x = +__tnInput(n); if (x > 1) __gas(x); };',
    ],
    [
        "                if (__res && typeof __res.length === 'number') __allocGas(__res.length * bpe);",
        "                if (__res && typeof __res.length === 'number') __allocGas(__tnInput(__res.length) * bpe);",
    ],
    [
        '            var n = +v;',
        '            var n = +__tnInput(v);',
    ],
    [
        "            if (args != null && typeof args.length === 'number' && args.length > __GROW_THRESHOLD) __gas(args.length);",
        "            if (args != null && typeof args.length === 'number' && __tnInput(args.length) > __GROW_THRESHOLD) __gas(args.length);",
    ],
    // The syntax helpers are reachable through globalThis, so their list arguments can
    // be contract array-likes whose length is a string.
    [
        '        for (i = 0; i < cooked.length; i++) { L = __slen(cooked[i]); total += L; if (L > maxLen) maxLen = L; }',
        '        for (i = 0; i < __tnInput(cooked.length); i++) { L = __slen(cooked[i]); total += L; if (L > maxLen) maxLen = L; }',
    ],
    [
        '        for (i = 0; i < exprs.length; i++) { L = __slen(exprs[i]); total += L; if (L > maxLen) maxLen = L; }',
        '        for (i = 0; i < __tnInput(exprs.length); i++) { L = __slen(exprs[i]); total += L; if (L > maxLen) maxLen = L; }',
    ],
    [
        '        for (i = 0; i < exprs.length; i++) args.push(exprs[i]);',
        '        for (i = 0; i < __tnInput(exprs.length); i++) args.push(exprs[i]);',
    ],
    [
        '        for (var i = 0; i < parts.length; i++) {',
        '        for (var i = 0; i < __tnInput(parts.length); i++) {',
    ],
    [
        '        for (var i = 0; i < segments.length; i++) {',
        '        for (var i = 0; i < __tnInput(segments.length); i++) {',
    ],
    [
        '        for (var i = 0; i < targets.length; i++) {',
        '        for (var i = 0; i < __tnInput(targets.length); i++) {',
    ],
    [
        "    __lockGlobal('__setconcatL', function(obj, key, rhsThunk) {\n        var a = obj[key];",
        "    __lockGlobal('__setconcatL', function(obj, key, rhsThunk, kind, op, setter) {\n        if (kind) return __tnDispatch(obj, key, rhsThunk, kind, op, setter); var a = obj[key];",
    ],
    [
        "    __lockGlobal('__objspreadmeter', function(val) {\n        if (val != null) {",
        "    __lockGlobal('__objspreadmeter', function(val, kind) {\n        if (kind === 1) return __tnInput(val); if (kind === 2) { __tnRememberSources(val); return val; } if (val != null) {",
    ],
];

const HELPERS = `    // ----- ToNumber size meter (armed harness only) -----
    // Declared as hoisted functions: rules inserted earlier call __tnInput from
    // harness setup, before this block runs, always with a primitive.
    var __tnPrimitiveKey = typeof Symbol === 'function' ? Symbol.toPrimitive : null;
    function __tnPrimitive(value, hint) {
        if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value;
        var method, result;
        if (__tnPrimitiveKey !== null) {
            method = value[__tnPrimitiveKey];
            if (method !== undefined && method !== null) {
                if (typeof method !== 'function') throw new TypeError('Cannot convert object to primitive value');
                result = __tnCall(method, value, hint);
                if (result === null || (typeof result !== 'object' && typeof result !== 'function')) return result;
                throw new TypeError('Cannot convert object to primitive value');
            }
        }
        var first = hint === 'string' ? 'toString' : 'valueOf';
        var second = hint === 'string' ? 'valueOf' : 'toString';
        method = value[first];
        if (typeof method === 'function') {
            result = __tnCall(method, value);
            if (result === null || (typeof result !== 'object' && typeof result !== 'function')) return result;
        }
        method = value[second];
        if (typeof method === 'function') {
            result = __tnCall(method, value);
            if (result === null || (typeof result !== 'object' && typeof result !== 'function')) return result;
        }
        throw new TypeError('Cannot convert object to primitive value');
    }
    var __tnCall = __getProto(__tnPrimitive).call.bind(__getProto(__tnPrimitive).call);
    var __tnFnProto = __getProto(__tnPrimitive);
    var __tnFnToString = __tnFnProto.toString;
    var __tnFnToStringDesc = __getOwnDesc(__tnFnProto, 'toString');
    var __tnSourceMap = new __tnRawMap();
    var __tnSourceGet = Map.prototype.get;
    var __tnSourceSet = __tnRawMapSet;
    var __tnRememberSources = function(pairs) {
        for (var i = 0; i < pairs.length; i++)
            __tnCall(__tnSourceSet, __tnSourceMap, pairs[i][0], pairs[i][1]);
    };
    var __tnFunctionToString = function() {
        var source = __tnCall(__tnFnToString, this);
        var preserved = __tnCall(__tnSourceGet, __tnSourceMap, source);
        return preserved === undefined ? source : preserved;
    };
    function __tnCharge(value) { if (typeof value === 'string') __allocGas(value.length); return value; }
    function __tnInput(value) { return __tnCharge(__tnPrimitive(value, 'number')); }
    // Hand a native its argument unconverted: the native's own ToPrimitive call
    // reaches the shim at its usual step, which converts the original value once
    // and charges the resulting string length.
    var __tnDefer = function(value) {
        if (typeof value !== 'string' && (value === null || (typeof value !== 'object' && typeof value !== 'function'))) return value;
        if (__tnPrimitiveKey === null) return __tnInput(value);
        var shim = {};
        __defProp(shim, __tnPrimitiveKey, { value: function(hint) { return __tnCharge(__tnPrimitive(value, hint)); } });
        return shim;
    };
    var __tnIsObject = function(v) { return v !== null && (typeof v === 'object' || typeof v === 'function'); };
    var __tnCompare = function(a, b, op) {
        if (op === '==' || op === '!=') {
            var ta, tb;
            if (__tnIsObject(a) && b != null && !__tnIsObject(b)) a = __tnPrimitive(a, 'default');
            if (__tnIsObject(b) && a != null && !__tnIsObject(a)) b = __tnPrimitive(b, 'default');
            ta = typeof a; tb = typeof b;
            if (ta === 'string' && (tb === 'number' || tb === 'bigint' || tb === 'boolean')) __tnCharge(a);
            if (tb === 'string' && (ta === 'number' || ta === 'bigint' || ta === 'boolean')) __tnCharge(b);
            return op === '==' ? a == b : a != b;
        }
        a = __tnPrimitive(a, 'number'); b = __tnPrimitive(b, 'number');
        if (!(typeof a === 'string' && typeof b === 'string')) { __tnCharge(a); __tnCharge(b); }
        if (op === '<') return a < b; if (op === '>') return a > b;
        if (op === '<=') return a <= b; return a >= b;
    };
    var __tnCalculate = function(a, b, op) {
        a = __tnInput(a); b = __tnInput(b);
        if (op === '-' || op === '-=') return a - b; if (op === '*' || op === '*=') return a * b;
        if (op === '/' || op === '/=') return a / b; if (op === '%' || op === '%=') return a % b;
        if (op === '**' || op === '**=') return a ** b; if (op === '&' || op === '&=') return a & b;
        if (op === '|' || op === '|=') return a | b; if (op === '^' || op === '^=') return a ^ b;
        if (op === '<<' || op === '<<=') return a << b; if (op === '>>' || op === '>>=') return a >> b;
        return a >>> b;
    };
    // Kinds: 'i' identifier (get and set thunks), 's' super member (key-taking get
    // and set thunks), 'm' plain member (object and key).
    var __tnStore = function(target, key, kind, setter, value) {
        if (kind === 'i') key(value); else if (kind === 's') setter(key, value); else target[key] = value;
    };
    var __tnDispatch = function(target, key, rhsThunk, kind, op, setter) {
        if (kind === 'b') return __tnCompare(target, key, op);
        if (kind === 'a') return __tnCalculate(target, key(), op);
        var old = kind === 'i' ? target() : kind === 's' ? target(key) : target[key], result, next;
        if (op === '++pre' || op === '++post' || op === '--pre' || op === '--post') {
            next = __tnInput(old);
            result = op === '++pre' || op === '++post' ? next++ : next--;
            __tnStore(target, key, kind, setter, next);
            return op === '++pre' || op === '--pre' ? next : result;
        }
        result = __tnCalculate(old, rhsThunk(), op);
        __tnStore(target, key, kind, setter, result);
        return result;
    };
    var __tnNumber = globalThis.Number;
    var __tnWrappedNumber = function(value) {
        if (!arguments.length) return new.target ? new __tnNumber() : __tnNumber();
        var input = __tnInput(value);
        if (new.target) {
            var boxed = new __tnNumber(input);
            if (new.target !== __tnWrappedNumber && new.target.prototype) __setProto(boxed, new.target.prototype);
            return boxed;
        }
        return __tnNumber(input);
    };
    var __tnCopyCallShape = function(wrapped, orig) {
        var name = __getOwnDesc(orig, 'name'), length = __getOwnDesc(orig, 'length');
        if (name) __defProp(wrapped, 'name', name);
        if (length) __defProp(wrapped, 'length', length);
        return wrapped;
    };
    __tnFnToStringDesc.value = __tnCopyCallShape(__tnFunctionToString, __tnFnToString);
    __defProp(__tnFnProto, 'toString', __tnFnToStringDesc);
    __tnWrappedNumber.prototype = __tnNumber.prototype;
    __adoptStatics(__tnWrappedNumber, __tnNumber);
    __tnCopyCallShape(__tnWrappedNumber, __tnNumber);
    // Replace a global binding's value and keep its attributes, so a contract sees the
    // same writable and configurable global on both sides of the gate.
    var __tnInstallGlobal = function(name, value) {
        var d = __getOwnDesc(globalThis, name);
        try {
            __defProp(globalThis, name, d ? { value: value, writable: d.writable, configurable: d.configurable,
                enumerable: d.enumerable } : { value: value, writable: true, configurable: true, enumerable: false });
        } catch(e) {}
    };
    __lockMethod(__tnNumber.prototype, 'constructor', __tnWrappedNumber);
    __tnInstallGlobal('Number', __tnWrappedNumber);
    var __tnWrapGlobal = function(orig) {
        return __tnCopyCallShape((value) => orig(__tnInput(value)), orig);
    };
    var __tnGlobalNames = ['isNaN', 'isFinite'];
    for (var __tngi = 0; __tngi < __tnGlobalNames.length; __tngi++) {
        var __tngn = __tnGlobalNames[__tngi], __tngo = globalThis[__tngn];
        if (typeof __tngo === 'function') __tnInstallGlobal(__tngn, __tnWrapGlobal(__tngo));
    }
    var __tnWrapMath = function(orig) {
        var wrapped = (...args) => {
            for (var i = 0; i < args.length; i++) args[i] = __tnInput(args[i]);
            return orig(...args);
        };
        return __tnCopyCallShape(wrapped, orig);
    };
    var __tnMath = {};
    var __tnMathNames = __ownNames(Math);
    for (var __tnmi = 0; __tnmi < __tnMathNames.length; __tnmi++) {
        var __tnmn = __tnMathNames[__tnmi];
        var __tnmd = __getOwnDesc(Math, __tnmn);
        if (__tnmd && typeof __tnmd.value === 'function') __tnmd.value = __tnWrapMath(__tnmd.value);
        if (__tnmd) __defProp(__tnMath, __tnmn, __tnmd);
    }
    __tnInstallGlobal('Math', __freeze(__tnMath));
    // ----- end ToNumber size meter -----
`;

const LABEL = 'tonumber size meter';

function buildToNumberSizeMeterHarness(source) {
    return deriveHarness(source, [{ label: LABEL, edits: EDITS, helpers: HELPERS }]);
}

const HARNESS_SOURCE_TONUMBER_SIZE_METER = buildToNumberSizeMeterHarness(HARNESS_SOURCE);

module.exports = {
    LABEL, EDITS, HELPERS,
    HARNESS_SOURCE_TONUMBER_SIZE_METER, buildToNumberSizeMeterHarness,
};
