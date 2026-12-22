#!/usr/bin/env node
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
 * Measure armed allocation shapes at the gas ceiling.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { createVM, execute } = require('../../fuzz/helpers/harness.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'allocation-heap-probe' };
const wide = Array.from({ length: 128 }, (_, i) => 'p' + i + ':i').join(',');
const fields = Array.from({ length: 500 }, (_, i) => 'this.p' + i + '=i;').join('');
const writes = Array.from({ length: 100 }, () => 'a[n++]=i;').join('');
const arrows = Array.from({ length: 100 }, () => '()=>i').join(',');
const slots = Array.from({ length: 500 }, (_, i) => 'v' + i).join(',');
const slotInits = slots.replace(/,/g, '=i,') + '=i';
const blockSlots = Array.from({ length: 300 }, (_, i) => 'v' + i).join(',');
const manyArgs = Array.from({ length: 100 }, () => 'i').join(',');
// Contract-level setup for the context and arguments shapes, run once before the loop.
const SETUP = {
    wideContext: 'function mk(i){var ' + slotInits + ';return function(){return [' + slots + ']}}',
    wideContextUnused: 'function mk(i){var ' + slotInits + ';if(i<0)(function(){return [' + slots +
        ']});return function(){return v0}}',
    argumentsObject: 'function g(){return arguments}',
    applyArguments: 'function g(){return arguments}var big=Array.from({length:4000},Number);',
    blockContext: '',
};
// Builtin, write and collection shapes run against one shared data set.
const DATA = 'var arr=[],obj={},A=Array,o={A:Array};for(var j=0;j<4000;j++)arr.push(j);' +
    'for(var j=0;j<128;j++)obj["k"+j]=j;var str="x".repeat(4000),pj=JSON.stringify(arr),' +
    'objs="["+Array(400).fill("{}").join(",")+"]",big=new Set(arr),es=arr.map(function(x){return [x,x]}),' +
    'gm=globalThis.gm=new Map(),gs=globalThis.gs=new Set();function g(){return g.arguments}';
const BUILTIN_SHAPES = {
    arrayCall: 'a.push(Array(16000))', arrayNew: 'a.push(new Array(16000))', arrayAlias: 'a.push(new A(16000))',
    arrayApply: 'a.push(Array.apply(null,[16000]))', arrayMember: 'a.push(new o.A(16000))',
    lengthGrowth: 'var b=[];b.length=16000;a.push(b)', indexPastLength: 'var b=[];b[1000]=i;a.push(b)',
    plainIndexGap: 'var b={};b[1000]=i;a.push(b)', sliceCopy: 'a.push(arr.slice(0))',
    splitChars: 'a.push(str.split(""))', mapNumber: 'a.push(arr.map(Number))', arrayFrom: 'a.push(Array.from(arr))',
    keysOfArray: 'a.push(Object.keys(arr))', entriesOfObject: 'a.push(Object.entries(obj))',
    assignObject: 'a.push(Object.assign({},obj))', descriptors: 'a.push(Object.getOwnPropertyDescriptors(obj))',
    jsonParseObjects: 'a.push(JSON.parse(objs))', jsonParseNumbers: 'a.push(JSON.parse(pj))',
    arraySpread: 'a.push([...arr])', objectSpread: 'a.push({...obj})', fnArguments: 'a.push(g(1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16))',
    iteratorToArray: 'a.push(arr.values().toArray())', groupBy: 'a.push(Object.groupBy(arr,function(x){return x%64}))',
    setUnion: 'a.push(big.union(gs))', mapFromEntries: 'a.push(new Map(es))', setFromArray: 'a.push(new Set(arr))',
    mapGrowth: 'gm.set(i,i)', setGrowth: 'gs.add(i)', hugeArray: 'if(i===0)a.push(Array(700000).fill(0))',
    hugeAlias: 'if(i===0)a.push(new A(5000000))', hugeLength: 'if(i===0){var b=[];b.length=900000;a.push(b.fill(0))}',
};
for (const name of Object.keys(BUILTIN_SHAPES)) SETUP[name] = DATA;
// Writes whose growth depends on the final key or value, native writers in every
// call form, and builtin iterator drains.
const SINK_DATA = DATA + ';var kl={toString:function(){return "length"}},lv={valueOf:function(){return 16000}},' +
    'lk={},ck=1000,pf=[].push,ones=arr.map(function(){return 1});lk[16000]=1;function h(){return arguments}' +
    'var ag=h.apply(null,arr),gap={};gap[1000]=1';
const SINK_SHAPES = {
    lengthKey: 'var b=[];b["length"]=16000;a.push(b)', lengthCompound: 'var b=[];b.length+=16000;a.push(b)',
    lengthValueOf: 'var b=[];b.length=lv;a.push(b)', lengthPattern: 'var b=[];[b.length]=[16000];a.push(b)',
    lengthForIn: 'var b=[];for(b.length in lk);a.push(b)', objectKeyLength: 'var b=[];b[kl]=16000;a.push(b)',
    indexPattern: 'var b=[];[b[1000]]=[i];a.push(b)', indexForOf: 'var b=[];for(b[1000] of [i]);a.push(b)',
    arrayKey: 'var b=[];b[[1000]]=i;a.push(b)', pushApply: 'var b=[];b.push.apply(b,arr);a.push(b)',
    pushAlias: 'var b=[];pf.apply(b,arr);a.push(b)', unshiftApply: 'var b=[];b.unshift.apply(b,arr);a.push(b)',
    assignIndex: 'var b=[];Object.assign(b,{1000:i});a.push(b)', assignLength: 'var b=[];Object.assign(b,{length:16000});a.push(b)',
    literalKey: 'a.push({[ck]:i})', valuesSpread: 'a.push([...arr.values()])', entriesFrom: 'a.push(Array.from(arr.entries()))',
    entriesToArray: 'a.push(arr.entries().toArray())', restIterator: 'var [...c]=arr.values();a.push(c)',
    argumentsSpread: 'a.push([...ag])', filterBoolean: 'a.push(ones.filter(Boolean))',
    fillArrayLike: 'a.push(Array.prototype.fill.call({length:4000},0))',
    reverseArrayLike: 'var q={0:1,length:1000};Array.prototype.reverse.call(q);a.push(q)',
    spreadGap: 'a.push({...gap})', objectRestGap: 'var {x,...r}=gap;a.push(r)',
    fromEntriesGap: 'a.push(Object.fromEntries([[1000,i]]))', groupByGap: 'a.push(Object.groupBy([i],function(){return 1000}))',
};
for (const name of Object.keys(SINK_SHAPES)) SETUP[name] = SINK_DATA;
// Builtins whose result is sized by what their inputs reference: a thousand
// references to one long string, nested arrays reached through getters and a
// prototype, and replacement patterns that repeat the receiver.
const OUTPUT_DATA = 'var big4=Array(4000).fill(1),nest4=[big4,big4,big4,big4],nest1=[big4],bigs="x".repeat(100000),' +
    'refs=Array(1000).fill(bigs),ones=Array(1000).fill(1),u8=new Uint8Array(1000),as="a".repeat(1000),' +
    'as10k="a".repeat(10000),gflat=[],pproto={};for(var j=0;j<200;j++){gflat.__defineGetter__(j,function(){' +
    'return big4});pproto[j]=big4}var pflat={__proto__:pproto,length:200},inner=[bigs,bigs,bigs,bigs,bigs],' +
    'nestRefs=Array(200).fill(inner),src=Array(1000).fill(1),srcRefs=Array(900).fill(src),sm;' +
    'class SM extends Array{static get [Symbol.species](){sm[0]=big4;sm[1]=big4;sm[2]=big4;sm[3]=big4;return Array}}' +
    'sm=SM.from([0,0,0,0])';
const OUTPUT_SHAPES = {
    flatNested: 'a.push(nest4.flat())', flatMapReturn: 'a.push(nest1.flatMap(function(x){return x}))',
    flatGetter: 'a.push(gflat.flat())', flatProto: 'a.push(Array.prototype.flat.call(pflat))',
    joinRefs: 'a.push(refs.join(""))', joinSeparator: 'a.push(ones.join(bigs))', joinNested: 'a.push(nestRefs.join(""))',
    templateRefs: 'a.push(`${refs}`)', typedJoin: 'a.push(u8.join(bigs))', stringifyRefs: 'a.push(JSON.stringify(refs))',
    replaceAllString: 'a.push(as.replaceAll("a",bigs))',
    replaceAllCallback: 'a.push(as.replaceAll("a",function(){return bigs}))',
    replaceAllSuffix: 'a.push(as10k.replaceAll("a","$\'"))',
    flatSpecies: 'sm[0]=0;sm[1]=0;sm[2]=0;sm[3]=0;a.push(sm.flat())', concatRefs: 'a.push([].concat.apply([],srcRefs))',
    flatLeafGetter: 'outer[1]=0;outer[2]=0;outer[3]=0;a.push(outer.flat())',
};
for (const name of Object.keys(OUTPUT_SHAPES)) SETUP[name] = OUTPUT_DATA;
// Light enough that, without the activation, each concat completes and is kept.
SETUP.concatRefs = 'var src=Array(1000).fill(1),srcRefs=Array(300).fill(src)';
SETUP.flatLeafGetter = 'var big4=Array(4000).fill(1),inner=[0],outer=[inner,0,0,0];' +
    'inner.__defineGetter__(0,function(){outer[1]=big4;outer[2]=big4;outer[3]=big4;return 1})';
const SHAPES = {
    object8: 'a.push({p:i,q:i,r:i,s:i,t:i,u:i,v:i,w:i})',
    emptyObject: 'a.push({})',
    emptyArray: 'a.push([])',
    oneArray: 'a.push([i])',
    nestedArrays: 'a.push([[i],[i]])',
    holeyArray: 'a.push([i,,,,i])',
    wideObject: 'a.push({' + wide + '})',
    constructorFields: 'a.push(new C(i))',
    classInstance: 'a.push(new K(i))',
    propertyWrites: writes,
    functionExpression: 'a.push(function(){return i})',
    arrowArguments: 'a.push(' + arrows + ')',
    conditionalDeclaration: 'if(1)function f(){return i;}a.push(f)',
    objectCreateNull: 'a.push(Object.create(null))',
    objectCreateProto: 'a.push(Object.create(p))',
    boundFunction: 'a.push(identity.bind(null))',
    arrayIterator: 'a.push(p.values())',
    regexpLiteral: 'a.push(/abcdefghijklmnopqrstuvwxyz0123456789/)',
    stringConcatControl: 's += "x"',
    wideContext: 'a.push(mk(i))',
    wideContextUnused: 'a.push(mk(i))',
    blockContext: '{let ' + blockSlots.split(',').map((v) => v + '=i').join(',') +
        ';a.push(function(){return [' + blockSlots + ']})}',
    argumentsObject: 'a.push(g(' + manyArgs + '))',
    applyArguments: 'a.push(g.apply(null,big))',
    ...BUILTIN_SHAPES,
    ...SINK_SHAPES,
    ...OUTPUT_SHAPES,
};

function source(step, name) {
    if (Object.prototype.hasOwnProperty.call(SETUP, name)) return 'module.exports=function(){' + SETUP[name] +
        ';var a=globalThis.keepAlive=[],s="",n=0,p=[];' +
        'for(var i=0;i<1000000;i++){' + step + '}return a.length+s.length;};';
    const setup = step.includes('new C') ?
        'function C(i){' + fields + '}' :
        (step.includes('new K') ? 'class K{constructor(i){' + fields + '}}' :
            (step.includes('identity.bind') ? 'function identity(x){return x;}' : ''));
    return 'module.exports=function(){' + setup + 'var a=[],s="",n=0,p=[];' +
        'for(var i=0;i<1000000;i++){' + step + '}return a.length+s.length;};';
}

async function measure(name, step, network) {
    const vm = createVM({ maxCpuTimeMs: 30000 });
    let heap = null;
    const dispose = vm.isolateManager.dispose.bind(vm.isolateManager);
    vm.isolateManager.dispose = (isolate) => {
        if (isolate && !isolate.isDisposed) heap = isolate.getHeapStatisticsSync();
        dispose(isolate);
    };
    vm.beginBlock();
    try {
        const result = await execute(vm, source(step, name), { network, blockContext: BLOCK });
        return { name, status: result.error && result.error.split(':')[0], gasUsed: result.gasUsed,
            usedHeapBytes: heap && heap.used_heap_size, heapLimitBytes: heap && heap.heap_size_limit,
            totalHeapBytes: heap && heap.total_heap_size };
    } finally { vm.endBlock(); }
}

(async function main() {
    const rows = [];
    const selected = process.argv[2] ? [[process.argv[2], SHAPES[process.argv[2]]]] : Object.entries(SHAPES);
    if (selected.some(([, step]) => !step)) throw new Error('unknown allocation shape');
    const network = process.argv[3] || 'regtest';
    for (const [name, step] of selected) rows.push(await measure(name, step, network));
    process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
})().catch((error) => { process.stderr.write(error.stack + '\n'); process.exitCode = 1; });
