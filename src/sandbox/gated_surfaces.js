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
 * Flag-day-gated native surfaces removed from the contract isolate.
 ********************************************************************/
// @ts-nocheck

const { BIGINT_SURFACE_STRIPPED_GLOBAL_NAMES } = require('../stripped-globals.js');

const BIGINT_SURFACE_STRIPPED_PROTO_METHODS = Object.freeze([
    { proto: 'DataView', method: 'getBigInt64' },
    { proto: 'DataView', method: 'getBigUint64' },
    { proto: 'DataView', method: 'setBigInt64' },
    { proto: 'DataView', method: 'setBigUint64' },
]);
const BIGINT_SURFACE_NEUTERED_PROTO_CONSTRUCTORS = Object.freeze(['BigInt']);

const FLOAT_SURFACE_STRIPPED_GLOBAL_NAMES = Object.freeze([
    'Float16Array', 'Float32Array', 'Float64Array',
]);
const FLOAT_SURFACE_STRIPPED_PROTO_METHODS = Object.freeze([
    { proto: 'DataView', method: 'getFloat16' },
    { proto: 'DataView', method: 'getFloat32' },
    { proto: 'DataView', method: 'getFloat64' },
    { proto: 'DataView', method: 'setFloat16' },
    { proto: 'DataView', method: 'setFloat32' },
    { proto: 'DataView', method: 'setFloat64' },
]);

function stripScriptSurface(enabled, label, globalNames, protoMethods) {
    if (!enabled) return '';
    return `
    (function() {
        var globalNames = ${JSON.stringify(globalNames)};
        for (var g = 0; g < globalNames.length; g++) {
            try { delete globalThis[globalNames[g]]; } catch(e) {}
            try { globalThis[globalNames[g]] = undefined; } catch(e) {}
            assertRemoved(globalThis, globalNames[g], globalNames[g]);
        }
        var protoMethods = ${JSON.stringify(protoMethods)};
        for (var i = 0; i < protoMethods.length; i++) {
            var proto = _PROTOS[protoMethods[i].proto];
            if (!proto) throw new Error('${label}: unmapped proto ' + protoMethods[i].proto);
            try {
                Object.defineProperty(proto, protoMethods[i].method,
                    { value: undefined, writable: false, configurable: false });
            } catch(e) {}
            assertNeutered(proto, protoMethods[i].method, '${label} ' + protoMethods[i].proto);
        }
    })();
`;
}

function stripScriptBigIntSurface(enabled) {
    const base = stripScriptSurface(enabled, 'BIGINT_SURFACE_STRIPPED_PROTO_METHODS',
        BIGINT_SURFACE_STRIPPED_GLOBAL_NAMES, BIGINT_SURFACE_STRIPPED_PROTO_METHODS);
    if (!enabled) return base;
    return base + `
    (function() {
        var ctorTargets = ${JSON.stringify(BIGINT_SURFACE_NEUTERED_PROTO_CONSTRUCTORS)};
        for (var j = 0; j < ctorTargets.length; j++) {
            var ctorProto = _PROTOS[ctorTargets[j]];
            if (!ctorProto) throw new Error('BIGINT_SURFACE_NEUTERED_PROTO_CONSTRUCTORS: unmapped proto ' + ctorTargets[j]);
            try { Object.defineProperty(ctorProto, 'constructor',
                { value: undefined, writable: false, configurable: false }); } catch(e) {}
            assertNeutered(ctorProto, 'constructor', 'BIGINT_SURFACE_NEUTERED_PROTO_CONSTRUCTORS ' + ctorTargets[j]);
        }
    })();
`;
}

function stripScriptFloatSurface(enabled) {
    return stripScriptSurface(enabled, 'FLOAT_SURFACE_STRIPPED_PROTO_METHODS',
        FLOAT_SURFACE_STRIPPED_GLOBAL_NAMES, FLOAT_SURFACE_STRIPPED_PROTO_METHODS);
}

module.exports = {
    BIGINT_SURFACE_STRIPPED_GLOBAL_NAMES,
    BIGINT_SURFACE_STRIPPED_PROTO_METHODS,
    BIGINT_SURFACE_NEUTERED_PROTO_CONSTRUCTORS,
    FLOAT_SURFACE_STRIPPED_GLOBAL_NAMES,
    FLOAT_SURFACE_STRIPPED_PROTO_METHODS,
    stripScriptBigIntSurface,
    stripScriptFloatSurface,
};
