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
 ********************************************************************/
// @ts-nocheck
'use strict';

// One program per builtin: a chain of objects whose conversion is that builtin bound to
// the object before, so each link is a builtin reached by another with no contract
// function in between. Prints, on the last line, one JSON object of ends.
const { createVM, execute } = require('../../../fuzz/helpers/harness.js');

const LINKS = 525;
const ROOTS = { Object, Function, Array, String, Number, Boolean, Symbol, Math, JSON, Map, Set, WeakMap, WeakSet, Error,
    TypeError, ArrayBuffer, DataView, Int8Array, Iterator: globalThis.Iterator };
const GLOBALS = ['parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURI', 'encodeURIComponent', 'decodeURI', 'escape', 'unescape'];

function methodsOf(holder, path) {
    return Object.getOwnPropertyNames(holder)
        .filter((key) => key !== 'constructor' && typeof Object.getOwnPropertyDescriptor(holder, key).value === 'function')
        .map((key) => path + '[' + JSON.stringify(key) + ']');
}

function builtins() {
    const paths = GLOBALS.concat(Object.keys(ROOTS));
    for (const [name, root] of Object.entries(ROOTS)) {
        if (root === undefined) continue;
        paths.push(...methodsOf(root, name));
        if (root.prototype) paths.push(...methodsOf(root.prototype, name + '.prototype'));
    }
    return paths.concat(methodsOf(Object.getPrototypeOf(Int8Array.prototype), 'Object.getPrototypeOf(Int8Array.prototype)'));
}

function program(path) {
    const args = path.includes('.prototype') && !path.startsWith('Function') ? 'o,"ab"' : '"ab",o';
    return `module.exports=function(){var f;try{f=${path}}catch(e){}if(typeof f!=="function")return "absent";var o="a",g,r;` +
        `for(var i=0;i<${LINKS};i++){g=f.bind(${args});o={valueOf:g,toString:g,length:1}}` +
        'try{r=typeof (""+o)}catch(e){r=e.name}return r}';
}

async function main() {
    const vm = createVM({ maxCpuTimeMs: 30000 });
    const ends = {};
    vm.beginBlock();
    try {
        for (const path of builtins()) {
            const result = await execute(vm, program(path),
                { network: 'regtest', blockContext: { height: 0, timestamp: 1900000000, hash: 'chains' } });
            ends[path] = [result.success ? result.returnValue : result.error, result.gasUsed];
        }
    } finally { vm.endBlock(); }
    process.stdout.write('\n' + JSON.stringify(ends));
}

main().catch((error) => { process.stderr.write(String(error.stack)); process.exitCode = 1; });
