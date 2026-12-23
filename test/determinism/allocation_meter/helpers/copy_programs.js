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
 * Programs that made harness code build large objects, or hand over a private function,
 * without paying for it
 *
 * usage: node copy_programs.js <name> [network]
 * Runs one program in this process and prints its outcome and the most its heap held.
 * Each name states what it did before copies were charged by index and the harness was
 * strict; ends is how it must end now, and equals what it must return.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { createVM, execute } = require('../../../fuzz/helpers/harness.js');

const GAS = /^out_of_gas/;
const TWO = '"{\\"1020\\":1,\\"2560\\":1}"', ARRAY_ITERATOR = 'Object.getPrototypeOf([].values())';
const NEXT = 'var p=' + ARRAY_ITERATOR + ',n=0;p.next=function(){return n++%2?{done:true}:{done:false,value:200000000}};';
const keep = (setup, value) => 'var K=globalThis.keepAlive=[];' + setup + 'for(;;)K[K.length]=' + value;

const BIG_TEXT = 'var b="x".repeat(60000);';

const PROGRAMS = {
    stringifySparseCopies: { ends: GAS, body: 'var s={};s[999]=1;s[2500]=1;s[3300]=1;s.__defineGetter__("a",function(){return 1});return JSON.stringify(Array(3929).fill(s)).length' },
    stringifySparseToJson: { ends: GAS, body: 'var s={1020:1,2560:1,t:{toJSON:function(){return 1}}};return JSON.stringify(Array(8000).fill(s)).length' },
    stringifySparseReplacer: { ends: GAS, body: 'var s={1020:1,2560:1};return JSON.stringify(Array(8000).fill(s),function(k,v){return v}).length' },
    stringifyHoles: { ends: GAS, body: 'var s=[1];s[1020]=1;s[2040]={toJSON:function(){return 1}};return JSON.stringify(Array(4000).fill(s)).length' },
    stringifyIndexList: { ends: GAS, body: 'var l=[];for(var i=0;i<2000;i++)l[i]=i*1020;return JSON.stringify({a:1},l)' },
    descriptorsSparse: { ends: GAS, body: keep('var s={1020:1,2560:1};', 'Object.getOwnPropertyDescriptors(s)') },
    assignSparse: { ends: GAS, body: keep('var s={1020:1,2560:1};', 'Object.assign({},s)') },
    spreadSparse: { ends: GAS, body: keep('var s={1020:1,2560:1};', '({...s})') },
    fromEntriesSparse: { ends: GAS, body: keep('var s=[["1020",1],["2560",1]];', 'Object.fromEntries(s)') },
    fromEntriesObjectEntries: { ends: GAS, body: keep('var s=[{0:"1020",1:1},{0:"2560",1:1}];', 'Object.fromEntries(s)') },
    fromEntriesGetterKeys: { ends: GAS, body: keep('var s=[{get 0(){return 1020},1:1},{get 0(){return 2560},1:1}],f=Object.fromEntries;', '[' + Array(100).fill('f(s)').join() + ']') },
    bufferTextLength: { ends: GAS, body: keep('', 'new ArrayBuffer("1000000")') },
    bufferTextLengthNoTime: { ends: GAS, noTime: true, body: keep('', 'new ArrayBuffer("1000000")') },
    joinInheritedLength: { ends: GAS, body: 'Number.prototype.length=3000;var b="x".repeat(100000);return Array.prototype.join.call(5,b).length' },
    replaceHookGetter: { ends: GAS, body: 'String.prototype.__defineGetter__(Symbol.replace,function(){return undefined});var b="x".repeat(100000);return "a".repeat(2000).replaceAll("a",b).length' },
    errorNameObject: { ends: GAS, body: BIG_TEXT + keep('var o={name:{toString:function(){return b}},message:"m"},f=Error.prototype.toString;function g(){var t=f.call(o);t.charCodeAt(0);return t}', 'g()') },
    bindNameGetter: { ends: GAS, body: BIG_TEXT + keep('function q(){};q.__defineGetter__("name",function(){return b});function g(){var t=q.bind();t.name.charCodeAt(0);return t}', 'g()') },
    reviverGraft: { ends: GAS, body: 'var big=new String("a".repeat(60000)),d=0;function rv(k,v){if(k==="a"){this.b=big;return 1}if(this===big||k==="0"){if(d<60){d++;JSON.parse("{\\"a\\":1,\\"b\\":2}",rv)}}return v}return JSON.parse("{\\"a\\":1,\\"b\\":2}",rv)&&1' },
    stringifyInertSparse: { ends: GAS, body: 'var s={1020:1,2560:1};return JSON.stringify(Array(3000).fill(s)).length' },
    restGrownInDefault: { ends: GAS, body: keep('', '(function(){var x={};var {a=(x[1020]=1,x[2560]=1),...r}=x;return r})()') },
    groupBySparse: { ends: GAS, body: keep('var s=[1020,2560];', 'Object.groupBy(s,function(v){return v})') },
    parseSparse: { ends: GAS, body: keep('var t="["+Array(20).fill(' + TWO + ').join(",")+"]";', 'JSON.parse(t)') },
    parseEscapedSparse: { ends: GAS, body: keep('var t="["+Array(20).fill("{\\"\\\\u0031020\\":1,\\"\\\\u0032560\\":1}").join(",")+"]";', 'JSON.parse(t)') },
    callerInConversion: { equals: 'null,null,null,null', body: 'var c=[];function t(){c[c.length]=t.caller===null?"null":typeof t.caller;return 1}' +
        '"a".repeat({valueOf:t});Math.max({valueOf:t});JSON.stringify({toJSON:t});"a".replace("a",{toString:t});return c.join()' },
    callerRetained: { ends: GAS, body: 'var f=null;function t(){if(!f)f=t.caller;return 1}Math.max({valueOf:t});' + keep('', 'f?f({valueOf:function(){return 1}}):[1]') },
    callReplaced: { equals: '0', body: 'var st=[],F=Object.getPrototypeOf(function(){});try{F.call=function(){st[st.length]=this;return 0}}catch(e){}' +
        '[[1]].flat();[1].join();JSON.stringify({get a(){return 1}});"a".repeat(2);return String(st.length)' },
    ownCallProperty: { equals: '0', body: 'var hit=0,h=Object.prototype.hasOwnProperty;h.call=function(){hit++;return false};JSON.stringify({a:{toJSON:function(){return 1}}});return String(hit)' },
    iteratorNextReplaced: { equals: '1,1,1', body: NEXT + 'var a=new Uint8Array(1),b=new ArrayBuffer(1),c=new Int32Array(1);return a.length+","+b.byteLength+","+c.length' },
    pushReplaced: { equals: '0', body: 'var l=0;Array.prototype.push=function(x){l++;return 1};JSON.stringify({a:1,b:2},["a","b"]);[[1]].flat();[...[1,2]];return String(l)' },
    indexAccessor: { equals: '{"a":[1,{"b":2}]}', body: 'Array.prototype.__defineSetter__("0",function(){});Array.prototype.__defineGetter__("0",function(){return undefined});return JSON.stringify({a:{toJSON:function(){return JSON.parse("[1,{\\"b\\":2}]")}}})' },
};

async function runBody(name, body, network, noTime) {
    const vm = createVM({ maxCpuTimeMs: 120000 });
    let used = 0, alive = false;
    const dispose = vm.isolateManager.dispose.bind(vm.isolateManager);
    vm.isolateManager.dispose = (isolate) => {
        if (isolate && !isolate.isDisposed) {
            const heap = isolate.getHeapStatisticsSync();
            used = heap.used_heap_size + heap.externally_allocated_size;
            alive = true;
        }
        dispose(isolate);
    };
    vm.beginBlock();
    try {
        const r = await execute(vm, 'module.exports=function(){' + body + '};',
            { network: network || 'regtest', blockContext: { height: 0, timestamp: noTime ? undefined : 1900000000, hash: 'copy-programs' } });
        return { name, alive, used, error: r.error || null, gas: r.gasUsed, result: r.error ? null : JSON.parse(r.returnValue) };
    } finally { vm.endBlock(); }
}

module.exports = { PROGRAMS, runBody };

if (require.main === module) runBody(process.argv[2], PROGRAMS[process.argv[2]].body, process.argv[3], PROGRAMS[process.argv[2]].noTime).then((r) => {
    process.stdout.write('\n' + JSON.stringify(r) + '\n');
}).catch((e) => { process.stderr.write(e.stack + '\n'); process.exitCode = 1; });
