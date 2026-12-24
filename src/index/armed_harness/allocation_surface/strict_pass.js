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
 * XChain VM: strict pass over an armed harness
 *
 * The last step of deriving a harness the allocation meter rule is part of
 * (../select.js). It rewrites the finished text, on the same lines, because these
 * rules hold for every line whichever rule wrote it:
 *   - the whole harness is strict, so no harness function shows its arguments or
 *     its caller to a contract callback that reads .caller;
 *   - a native is called through __amCall, never through its own call property or
 *     Function.prototype.call, which a contract can replace;
 *   - constructor arguments are read by index, never through the array iterator;
 *   - harness lists have no prototype, and grow only through the charged helpers
 *     (charged_copies.js);
 *   - a store into a contract object that sloppy code would drop stays silent;
 *   - the helpers the metered contract calls stay removable, so the contract script can
 *     take them off the global object before the contract runs (../../runtime/contract_io.js).
 * An entry that matches nothing in the harness with every rule armed throws at load.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { PROPERTY_GAS: PROPERTY } = require('../../../metering/allocation_costs.js');

const CAPTURES = 'var __amFnProto = Object.getPrototypeOf(function() {}), __amCall = __amFnProto.call.bind(__amFnProto.call), ' +
    '__amRawOwnDesc = Object.getOwnPropertyDescriptor, __amReflectSet = globalThis.__reflectSet;';

const REWRITES = [
    ['\n(function() {\n', "\n(function() { 'use strict'; " + CAPTURES + '\n'],
    ['var __getOwnDesc = Object.getOwnPropertyDescriptor;', 'var __getOwnDesc = __amOwnDesc;'],
    ['new Orig(...arguments)', '__amConstruct(Orig, arguments)'],
    ['jsonResult.charAt(0) ===', 'jsonResult[0] ==='],
    // A converted length goes on converted; strict arguments do not follow the parameter.
    ['__allocGas(len=+len);return', '__allocGas(len=+len);arguments[0]=len;return'],
    // The helpers, taken off the global object before a contract runs.
    ['        writable: false,\n        configurable: false,\n', '        writable: false,\n        configurable: true,\n'],
    ['        writable: false, configurable: false, enumerable: false\n', '        writable: false, configurable: true, enumerable: false\n'],
    ['__defProp(globalThis, name, { value: fn, writable: false, configurable: false,', '__defProp(globalThis, name, { value: fn, writable: false, configurable: true,'],
    // The depth guard's walk.
    ['var stack = [root];', 'var stack = __amScratch(root);'],
    ['var depths = [1]', 'var depths = __amScratch(1)'],
    ['path = forJson ? [] : null', 'path = forJson ? __amNullArray() : null'],
    ['stack.pop()', '__amPop(stack)'],
    ['depths.pop()', '__amPop(depths)'],
    ['stack.push(c); depths.push(d + 1);', '__amPut(stack, c); __amPut(depths, d + 1);'],
    // The JSON.stringify walk: its key filter, its frames and the copies it makes.
    ['        var list = [], i, v, t, item;', '        var list = __amNullArray(), i, v, t, item;'],
    ['{ seen[item] = true; list.push(item); }', '{ __gas(' + PROPERTY + '); __amKeySlots(item); seen[item] = true; __amPut(list, item); }'],
    ['var __rsfFrames = [];', 'var __rsfFrames = __amNullArray();'],
    ['var __rsfPools = [__rsfFrames];', 'var __rsfPools = __amScratch(__rsfFrames);'],
    ['pool = __rsfPools[__rsfNested] = [];', 'pool = __rsfPools[__rsfNested] = __amNullArray();'],
    ['if (fr.isArr) { fr.out = []; __setProto(fr.out, null); }', 'fr.out = __amCopy(fr.isArr, fr.keys, fr.n);'],
    ['            else { fr.out = { __proto__: null }; }\n', '\n'],
    // Spread and tagged template results.
    ['r.push(', '__amPut(r, '],
    ['args.push(', '__amPut(args, '],
    ['r[ks[j]] = val[ks[j]];', '__amDefine(r, ks[j], val[ks[j]]);'],
    ['receiver.length = value;', "__amStore(receiver, 'length', value);"],
];
const CALLS = /([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\.call\(/g;

function rewriteAll(source, onMiss) {
    let text = source;
    for (const [from, to] of REWRITES) {
        const parts = text.split(from);
        if (parts.length === 1) onMiss(from);
        text = parts.join(to);
    }
    return text.replace(CALLS, '__amCall($1, ');
}

const strictPass = (source) => rewriteAll(source, () => {});

// Every entry must match in the harness with every rule armed.
function proveStrictPass(source) {
    rewriteAll(source, (from) => { throw new Error('xchain-vm: strict pass matched nothing: ' + from.trim()); });
}

module.exports = { REWRITES, strictPass, proveStrictPass };
