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
 * Enumerate every function contract code can reach in a live sandbox.
 *
 * The walk runs as contract code, so it sees exactly what a contract sees:
 * it starts at globalThis and at one value of every kind syntax alone can
 * make (functions, generators, iterators, arguments, errors, literals), and
 * follows prototypes and every own string and symbol key, reading accessors
 * as functions instead of calling them. Each function is listed once, under
 * the first path that reached it, with every other path as an alias.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { createVM, execute } = require('../../../fuzz/helpers/harness.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'allocation-surface' };

// Values only syntax or a call can produce, whose prototypes no global names.
const SEEDS = [
    ['globalThis', 'globalThis'],
    ['Function.prototype', 'Object.getPrototypeOf(function(){})'],
    ['ArrayIterator.prototype', 'Object.getPrototypeOf([].values())'],
    ['StringIterator.prototype', 'Object.getPrototypeOf(""[Symbol.iterator]())'],
    ['MapIterator.prototype', 'Object.getPrototypeOf(new Map().entries())'],
    ['SetIterator.prototype', 'Object.getPrototypeOf(new Set().values())'],
    ['IteratorHelper.prototype', 'Object.getPrototypeOf([].values().take(0))'],
    ['WrapForValidIterator.prototype', 'Object.getPrototypeOf(Iterator.from({next:function(){return {done:true}}}))'],
    ['Iterator.prototype', 'Object.getPrototypeOf(Object.getPrototypeOf([].values()))'],
    ['String.prototype', 'Object.getPrototypeOf("")'],
    ['Number.prototype', 'Object.getPrototypeOf(0)'],
    ['Boolean.prototype', 'Object.getPrototypeOf(true)'],
    ['Symbol.prototype', 'Object.getPrototypeOf(Symbol.iterator)'],
    ['TypedArray', 'Object.getPrototypeOf(Uint8Array)'],
    ['TypedArray.prototype', 'Object.getPrototypeOf(Uint8Array.prototype)'],
    ['arguments', '(function(){return arguments})()'],
    ['strictArguments', '(function(){"use strict";return arguments})()'],
    ['error', '(function(){try{null.x}catch(e){return e}})()'],
];

// Generator syntax is refused before execution where its lint ban is active, so these
// seeds join the walk only where a contract could write them.
const GENERATOR_SEEDS = [
    ['GeneratorFunction.prototype', 'Object.getPrototypeOf(function*(){})'],
    ['Generator.prototype', 'Object.getPrototypeOf(Object.getPrototypeOf((function*(){})()))'],
];

function walkerSource(seeds) {
    return 'module.exports=function(){' +
        'var ids=new Map(),paths=[],rows=[],queue=[];' +
        'function add(path,v){' +
        'if(v===null||(typeof v!=="object"&&typeof v!=="function"))return;' +
        'var id=ids.get(v);' +
        'if(id!==undefined){if(typeof v==="function"&&rows[id].aliases.length<8)rows[id].aliases.push(path);return;}' +
        'id=rows.length;ids.set(v,id);' +
        'rows.push({path:path,fn:typeof v==="function",aliases:[]});queue.push([path,v]);}' +
        seeds.map(([name, expr]) => 'try{add(' + JSON.stringify(name) + ',' + expr + ')}catch(e){rows.push({path:' +
            JSON.stringify(name) + ',fn:false,failed:String(e.message),aliases:[]})}').join(';') + ';' +
        'for(var q=0;q<queue.length;q++){var path=queue[q][0],o=queue[q][1];' +
        'var keys=Object.getOwnPropertyNames(o).concat(Object.getOwnPropertySymbols(o));' +
        'for(var i=0;i<keys.length;i++){var k=keys[i],d=Object.getOwnPropertyDescriptor(o,k);if(!d)continue;' +
        'var label=path+(typeof k==="symbol"?"["+String(k).slice(7,-1)+"]":"."+k);' +
        'if("value" in d)add(label,d.value);else{add("get "+label,d.get);add("set "+label,d.set);}}' +
        'add("proto("+path+")",Object.getPrototypeOf(o));}' +
        'return rows.filter(function(r){return r.fn||r.failed}).map(function(r){' +
        'return [r.path,r.aliases,r.failed||0]});};';
}

// Returns { functions: [{ path, aliases }], failed: [[path, message]] }. `at` names the
// coin and block height to walk at, for a network whose surface differs between them.
async function walkSurface(network, at) {
    const vm = createVM({ maxCpuTimeMs: 60000, gasCeiling: 100000000 });
    const opts = { network: network || 'regtest', blockContext: at ? { ...BLOCK, height: at.height } : BLOCK };
    if (at) opts.contractAddress = 'C:' + at.coin + ':1';
    vm.beginBlock();
    try {
        const run = (seeds) => execute(vm, walkerSource(seeds), opts);
        let r = await run(SEEDS.concat(GENERATOR_SEEDS));
        if (r.error && /banned generator|unsupported syntax/.test(r.error)) r = await run(SEEDS);
        if (r.error) throw new Error('surface walk failed: ' + r.error);
        const rows = typeof r.returnValue === 'string' ? JSON.parse(r.returnValue) : r.returnValue;
        return {
            functions: rows.filter((row) => !row[2]).map((row) => ({ path: row[0], aliases: row[1] })),
            failed: rows.filter((row) => row[2]).map((row) => [row[0], row[2]]),
        };
    } finally { vm.endBlock(); }
}

module.exports = { walkSurface, SEEDS };

if (require.main === module) {
    walkSurface(process.argv[2]).then((s) => {
        process.stdout.write(JSON.stringify(s) + '\n');
    }).catch((e) => { process.stderr.write(e.stack + '\n'); process.exitCode = 1; });
}
