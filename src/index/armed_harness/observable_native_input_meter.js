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
 ********************************************************************/
// @ts-nocheck

const { HARNESS_SOURCE } = require('../runtime/harness_source.js');
const { deriveHarness } = require('./derivation.js');

const EDITS = [
    [
        '        var orig = globalThis[nm];',
        "        var orig = globalThis[nm]; if (typeof orig === 'function' && " +
        "(nm === 'parseInt' || nm === 'parseFloat')) { " +
        'var base = orig; orig = function() { if (new.target) return new base(...arguments); ' +
        '__gas(100000); return base.apply(this, arguments); }; }',
    ],
    [
        '        __allocGas(this == null ? 0 : this.length); return __fill.apply(this, arguments);',
        '        __allocGas(__oniStableLength(this, false, 0)); return __fill.apply(this, arguments);',
    ],
    [
        "        if (src && typeof src.length === 'number') { __allocGas(src.length); return __from.apply(this, arguments); }",
        '        var __oniFromIt = __oniIterUsed(src), __oniFromN = __oniFromIt < 0 ? 9007199254740991 : __oniStableLength(src, false, -1); ' +
        'if (__oniFromN >= 0) { __allocGas(__oniFromN); return __oniFromIt > 0 ? ' +
        '__oniChargeExcess(__from.apply(this, arguments), __oniFromN, 0, 1) : __from.apply(this, arguments); }',
    ],
    [
        "            if (src && typeof src.size === 'number') { __allocGas(src.size); return __from.apply(this, arguments); }",
        '            var __oniFromSize = __oniStableSize(src, -1); if (__oniFromSize >= 0) { __allocGas(__oniFromSize); ' +
        'return __oniChargeExcess(__from.apply(this, arguments), __oniFromSize, 0, 1); }',
    ],
    [
        '        var c = +count; if (c > 0) __allocGas(c * this.length); return __repeat.apply(this, arguments);',
        '        var s = __oniString(this), c = +count; if (c > 0) __allocGas(c * s.length); return __repeat.call(s, c);',
    ],
    [
        "            if (isTyped && a && typeof a.length === 'number') { __allocGas(a.length * bpe); return new Orig(...arguments); }",
        '            var __oniCtorIt = isTyped ? __oniIterUsed(a) : 0, ' +
        '__oniCtorN = isTyped ? (__oniCtorIt < 0 ? 9007199254740991 : __oniCopyLength(a, -1)) : -1; ' +
        'if (__oniCtorN >= 0) { __allocGas(__oniCtorN * bpe); return __oniCtorIt > 0 ? ' +
        '__oniChargeExcess(new Orig(...arguments), __oniCtorN, 1, bpe) : new Orig(...arguments); }',
    ],
    [
        "            if (isTyped && a && typeof a.size === 'number') { __allocGas(a.size * bpe); return new Orig(...arguments); }",
        '            var __oniCtorSize = isTyped ? __oniStableSize(a, -1) : -1; if (__oniCtorSize >= 0) { ' +
        '__allocGas(__oniCtorSize * bpe); return __oniChargeExcess(new Orig(...arguments), __oniCtorSize, 1, bpe); }',
    ],
    [
        "            if (a && typeof a.length === 'number') { __allocGas(a.length); return new Orig(...arguments); }",
        '            var __oniCollectionIt = __oniIterUsed(a), ' +
        '__oniCollectionN = __oniCollectionIt < 0 ? 9007199254740991 : __oniStableLength(a, false, -1); ' +
        'if (__oniCollectionN >= 0) { __allocGas(__oniCollectionN); ' +
        'return __oniChargeExcess(new Orig(...arguments), __oniCollectionN, 2, 1); }',
    ],
    [
        "            if (a && typeof a.size === 'number') { __allocGas(a.size); return new Orig(...arguments); }",
        '            var __oniCollectionSize = __oniStableSize(a, -1); if (__oniCollectionSize >= 0) { ' +
        '__allocGas(__oniCollectionSize); return __oniChargeExcess(new Orig(...arguments), __oniCollectionSize, 2, 1); }',
    ],
    [
        '    var __meterLen = function(obj, name) {\n' +
        '        var orig = obj[name];\n        if (typeof orig !== \'function\') return;\n' +
        '        __lockMethod(obj, name, function() {\n            __allocGas(this == null ? 0 : this.length);\n' +
        '            return orig.apply(this, arguments);',
        '    var __meterLen = function(obj, name) {\n' +
        '        var orig = obj[name], kind = obj === String.prototype ? 1 : (typeof __TAProto !== \'undefined\' && obj === __TAProto ? 2 : 0);\n' +
        '        if (typeof orig !== \'function\') return;\n' +
        '        __lockMethod(obj, name, function() {\n            var r = kind === 1 ? __oniString(this) : this; __allocGas(kind === 1 ? r.length : __oniStableLength(this, kind === 2, 0));\n' +
        '            return orig.apply(r, arguments);',
    ],
    [
        '            var n = (this == null ? 0 : this.length);\n' +
        "            if (__meterUpgradeOn && typeof cmp !== 'function' && n > 1) {\n" +
        '                var lg = 0, m = 1;\n                while (m < n) { m *= 2; lg++; }\n' +
        '                var bytes = 0;\n                for (var i = 0; i < n; i++) {\n' +
        '                    var v = this[i];\n                    if (typeof v === \'string\') bytes += v.length;\n' +
        '                }\n                __allocGas(n * lg + bytes);',
        '            var n = __oniStableLength(this, false, 0);\n' +
        "            if (__meterUpgradeOn && typeof cmp !== 'function' && n > 1) {\n" +
        '                var lg = 0, m = 1;\n                while (m < n) { m *= 2; lg++; }\n' +
        '                __allocGas(n * lg); var bytes = 0;\n                for (var i = 0; i < n; i++) {\n' +
        '                    var v = this[i];\n                    if (typeof v === \'string\') bytes += v.length;\n' +
        '                }\n                __allocGas(bytes);',
    ],
    [
        '            } else {\n                __allocGas(n);\n            }\n            return orig.apply(this, arguments);',
        '            } else {\n                __allocGas(n);\n            } var __oniSortN = __oniStableLength(this, false, 0); if (__oniSortN !== n) __allocGas(__oniSortCost(__oniSortN, cmp));\n            return orig.apply(this, arguments);',
    ],
    [
        '            var __r = __ajoin.apply(this, arguments);',
        '            __oniWalkCharge(this); var __r = __ajoin.apply(this, arguments);',
    ],
    [
        '        __allocGas(this == null ? 0 : this.length);\n        return __ajoin.apply(this, arguments);',
        '        __allocGas(__oniStableLength(this, false, 0));\n        return __ajoin.apply(this, arguments);',
    ],
    [
        '            var __r = __aflat.apply(this, arguments);',
        '            __oniWalkCharge(this); var __r = __aflat.apply(this, arguments);',
    ],
    [
        '        __allocGas(this == null ? 0 : this.length);\n        return __aflat.apply(this, arguments);',
        '        __allocGas(__oniStableLength(this, false, 0));\n        return __aflat.apply(this, arguments);',
    ],
    [
        '    var __mreplace = function(name) {\n        var orig = String.prototype[name];\n' +
        "        if (typeof orig !== 'function') return;\n        __lockMethod(String.prototype, name, function() {\n" +
        '            var n = (this == null ? 0 : this.length);\n            if (__meterUpgradeOn) {\n' +
        '                var __r = orig.apply(this, arguments);',
        '    var __mreplace = function(name) {\n        var orig = String.prototype[name];\n' +
        "        if (typeof orig !== 'function') return;\n        __lockMethod(String.prototype, name, function() {\n" +
        '            var s = __oniString(this), n = s.length;\n            if (__meterUpgradeOn) {\n' +
        '                var __r = orig.apply(s, arguments);',
    ],
    [
        '            __allocGas(n);\n            return orig.apply(this, arguments);\n        });\n    };',
        '            __allocGas(n);\n            return orig.apply(s, arguments);\n        });\n    };',
    ],
    [
        '        var n = (this == null ? 0 : this.length);\n        for (var i = 0; i < arguments.length; i++) {\n' +
        '            var a = arguments[i];\n            n += (a && typeof a.length === \'number\') ? a.length : 1;',
        '        var n = __oniStableLength(this, false, 0);\n        for (var i = 0; i < arguments.length; i++) {\n' +
        '            var a = arguments[i], an = __oniStableLength(a, false, -1);\n            n += an >= 0 ? an : 1;',
    ],
    [
        '        __allocGas(n); return __aconcat.apply(this, arguments);',
        '        __allocGas(n); return __oniChargeExcess(__aconcat.apply(this, arguments), n, 0, 1);',
    ],
    [
        "    var __sconcat = String.prototype.concat;\n    if (typeof __sconcat === 'function') __lockMethod(String.prototype, 'concat', function() {\n" +
        '        var n = (this == null ? 0 : this.length);\n        for (var i = 0; i < arguments.length; i++) {\n' +
        '            var a = arguments[i];\n            n += (typeof a === \'string\') ? a.length : 1;\n' +
        '        }\n        __allocGas(n); return __sconcat.apply(this, arguments);',
        "    var __sconcat = String.prototype.concat;\n    if (typeof __sconcat === 'function') __lockMethod(String.prototype, 'concat', function() {\n" +
        '        var s = __oniString(this), n = s.length;\n        for (var i = 0; i < arguments.length; i++) {\n' +
        '            var a = arguments[i];\n            n += (typeof a === \'string\') ? a.length : 1;\n' +
        '        }\n        __allocGas(n); return __sconcat.apply(s, arguments);',
    ],
    [
        '                __allocGas(src && typeof src.length === \'number\' ? src.length : 0);',
        '                __allocGas(__oniCopyLength(src, 0));',
    ],
    [
        '                    var n = (this == null ? 0 : this.length);',
        '                    var n = __oniStableLength(this, true, 0);',
    ],
    [
        '                var probe = __sparseLengthProbe(this);\n                try {\n' +
        '                    return orig.apply(this, arguments);\n                } finally {\n' +
        '                    var n = probe.length();\n                    try { probe.restore(); }\n' +
        '                    finally { __allocGas(n); }\n                }',
        '                var n = __oniStableLength(this, false, 0);\n' +
        '                __allocGas(n);\n' +
        '                return orig.apply(this, arguments);\n\n\n\n\n',
    ],
    [
        '            var c = +count;\n            if (c > 0) __allocGas(c);\n            return __iterDrop.apply(this, arguments);',
        '            var c = +count;\n            if (c > 0) __allocGas(c);\n            return __iterDrop.call(this, c);',
    ],
    [
        "     'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase'].forEach(function(m) { __meterLen(String.prototype, m); });",
        "     'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase'].forEach(function(m) { __meterLen(String.prototype, m); }); " +
        "var __meterAlias = function(obj, name, metered, fixed) { if (typeof metered === 'function') __lockMethod(obj, name, fixed ? function() { __gas(100000); return metered.apply(this, arguments); } : metered); }; " +
        "__meterAlias(String.prototype, 'trimLeft', String.prototype.trimStart, true); " +
        "__meterAlias(String.prototype, 'trimRight', String.prototype.trimEnd, true); " +
        "__meterAlias(Number, 'parseInt', globalThis.parseInt || Number.parseInt); " +
        "__meterAlias(Number, 'parseFloat', globalThis.parseFloat || Number.parseFloat);",
    ],
];

const HELPERS = `    // ----- observable native-input meter (armed harness only) -----
    function __oniToLength(value) {
        var n = +value;
        if (!(n > 0)) return 0;
        return n < 9007199254740991 ? n - n % 1 : 9007199254740991;
    }
    function __oniLookup(receiver, key) {
        for (var current = receiver; current != null; current = __getProto(current)) {
            var desc = __getOwnDesc(current, key);
            if (desc) return desc;
        }
        return null;
    }
    // Run only built-in sizing getters: they execute no contract code, so the
    // native's own read returns the same value.
    function __oniNativeGetter(get) {
        return get !== undefined &&
            (get === __oniTypedLengthGet || get === __oniSetSizeGet || get === __oniMapSizeGet);
    }
    function __oniStableProperty(receiver, key, absent) {
        var desc;
        try { desc = __oniLookup(receiver, key); } catch (e) { return 9007199254740991; }
        if (!desc) return absent;
        if (!__hasOwn.call(desc, 'value'))
            return __oniNativeGetter(desc.get) ? __oniToLength(desc.get.call(receiver)) : 9007199254740991;
        if (desc.value !== null && (typeof desc.value === 'object' || typeof desc.value === 'function'))
            return 9007199254740991;
        try { return __oniToLength(desc.value); }
        catch (e) { return 9007199254740991; }
    }
    // Size a receiver the way its native reads it: TypedArray methods use the
    // internal length (0 for a non-typed receiver, which the native rejects),
    // generic methods resolve the length property.
    function __oniStableLength(receiver, typed, absent) {
        if (receiver == null) return absent;
        if (typed && __oniTypedLengthGet) {
            try { return __oniToLength(__oniTypedLengthGet.call(receiver)); }
            catch (e) { return 0; }
        }
        if (__isArray(receiver)) return receiver.length;
        return __oniStableProperty(receiver, 'length', absent);
    }
    // Classify a source's Symbol.iterator: -1 for a contract getter, which runs
    // inside the native and could resize the source after the charge; 1 when
    // the native will iterate; 0 when it reads the length instead.
    function __oniIterUsed(src) {
        if (src == null || __oniIterKey == null) return 0;
        var desc;
        try { desc = __oniLookup(src, __oniIterKey); } catch (e) { return -1; }
        if (!desc) return 0;
        if (!__hasOwn.call(desc, 'value')) return -1;
        return desc.value == null ? 0 : 1;
    }
    // Size a copy source: a typed source by its internal length, any other
    // source by its length property.
    function __oniCopyLength(src, absent) {
        if (src == null) return absent;
        if (__oniTypedLengthGet) {
            try { return __oniToLength(__oniTypedLengthGet.call(src)); } catch (e) {}
        }
        return __oniStableLength(src, false, absent);
    }
    // Charge a result beyond the precharge: contract code that runs inside the
    // native (an iterator, a species constructor, an element getter) can grow
    // the work after the charge. kind 0 sizes an array, 1 a typed array, 2 a
    // keyed collection.
    function __oniChargeExcess(result, charged, kind, unit) {
        var n = kind === 0 ? __oniStableLength(result, false, 0)
            : (kind === 1 ? __oniCopyLength(result, 0) : __oniStableSize(result, 0));
        if (n > charged) __allocGas((n - charged) * unit);
        return result;
    }
    function __oniStableSize(receiver, absent) {
        if (receiver == null) return absent;
        try { return __oniToLength(__oniSetSizeGet.call(receiver)); } catch (e) {}
        try { return __oniToLength(__oniMapSizeGet.call(receiver)); } catch (e) {}
        return __oniStableProperty(receiver, 'size', absent);
    }
    // Price the length a native join or flat walks before it starts. A real
    // Array is skipped where the depth guard already charged its width.
    function __oniWalkCharge(receiver) {
        if (!(__nrGuardOn && __isArray(receiver))) __allocGas(__oniStableLength(receiver, false, 0));
    }
    function __oniSortCost(n, cmp) {
        if (typeof cmp === 'function' || n <= 1) return n;
        var lg = 0, m = 1;
        while (m < n) { m *= 2; lg++; }
        return n * lg;
    }
    function __oniString(receiver) { return __sconcat.call('', receiver); }
    var __oniTypedProto = typeof Uint8Array === 'function' ? __getProto(Uint8Array.prototype) : null;
    var __oniTypedLengthDesc = __oniTypedProto && __getOwnDesc(__oniTypedProto, 'length');
    var __oniTypedLengthGet = __oniTypedLengthDesc && __oniTypedLengthDesc.get;
    var __oniSetSizeDesc = typeof Set === 'function' && __getOwnDesc(Set.prototype, 'size');
    var __oniSetSizeGet = __oniSetSizeDesc && __oniSetSizeDesc.get;
    var __oniMapSizeDesc = typeof Map === 'function' && __getOwnDesc(Map.prototype, 'size');
    var __oniMapSizeGet = __oniMapSizeDesc && __oniMapSizeDesc.get;
    var __oniIterKey = typeof Symbol === 'function' ? Symbol.iterator : null;
`;
const LABEL = 'observable native input meter';

function buildObservableNativeInputMeterHarness(source) {
    return deriveHarness(source, [{ label: LABEL, edits: EDITS, helpers: HELPERS }]);
}

const HARNESS_SOURCE_OBSERVABLE_NATIVE_INPUT_METER = buildObservableNativeInputMeterHarness(HARNESS_SOURCE);

module.exports = {
    LABEL, EDITS, HELPERS,
    HARNESS_SOURCE_OBSERVABLE_NATIVE_INPUT_METER,
    buildObservableNativeInputMeterHarness,
};
