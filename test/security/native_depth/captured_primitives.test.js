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

const assert = require('assert');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'captured' };

// Swaps every builtin a contract may replace for a recorder that forwards to it, then
// runs the wrappers and host calls through references taken before. Whatever the
// recorders see while one runs, the VM's own code reached.
const RECORDERS = `
    var seen={},busy=false,own=Object.getOwnPropertyNames,desc=Object.getOwnPropertyDescriptor;
    var parse=JSON.parse,stringify=JSON.stringify,keys=Object.keys,from=Array.from,assign=Object.assign;
    var join=[].join,flat=[].flat,map=[].map,sort=[].sort,concat=[].concat,slice=[].slice,split="".split,replace="".replace;
    var set=xchain.state.set,get=xchain.state.get,has=xchain.state.has,log=xchain.log,send=xchain.emit.broadcast,raw=String.raw;
    var call=Object.getPrototypeOf(function(){}).call.bind(Object.getPrototypeOf(function(){}).call);
    function record(name,f){return function R(){if(busy)seen[name]=1;
        var made=f.prototype&&this!==null&&typeof this==="object"&&Object.getPrototypeOf(this)===R.prototype;
        return made?new f(...arguments):f.apply(this,arguments)}}
    var holders=[[globalThis,""]],names=own(globalThis),i,j;
    for(i=0;i<names.length;i++){var v=globalThis[names[i]];
        if(v!==null&&(typeof v==="function"||typeof v==="object")&&v!==globalThis&&v!==xchain&&names[i].slice(0,2)!=="__"){
            holders.push([v,names[i]+"."]);if(typeof v==="function"&&v.prototype)holders.push([v.prototype,names[i]+".prototype."])}}
    holders.push([Object.getPrototypeOf([].values()),"ArrayIterator."],[Object.getPrototypeOf(new Map().keys()),"MapIterator."]);
    var swaps=[];
    for(i=0;i<holders.length;i++){names=own(holders[i][0]);for(j=0;j<names.length;j++){var d=desc(holders[i][0],names[j]);
        if(names[j]!=="constructor"&&names[j].slice(0,2)!=="__"&&names[j]!=="xchain"&&d&&typeof d.value==="function"&&d.writable)
            swaps.push([holders[i][0],names[j],record(holders[i][1]+names[j],d.value)])}}
    for(i=0;i<swaps.length;i++)try{swaps[i][0][swaps[i][1]]=swaps[i][2]}catch(e){}
    globalThis.JSON={parse:record("JSON.parse",parse),stringify:record("JSON.stringify",stringify)};
    function f(a,b,c){return a+b+c}
    busy=true;
    `;
const STEPS = `
    parse("[1,{\\"a\\":[2]}]");parse("[1,2]",function(k,v){return v});stringify({a:[1,2]});stringify([1],function(k,v){return v},2);
    call(join,[1,2]);call(flat,[1,[2]]);call(map,[1,2],function(v){return v});call(sort,[2,1]);call(concat,[1],[2]);call(slice,[1,2],1);
    call(split,"a,b",",");call(replace,"ab","a","c");raw({raw:["a","b"]},1);keys({a:1});from([1,2]);assign({},{a:1});
    [...[1,2]];f(...[1,2,3]);f.apply(null,[1,2,3]);f.bind(null,1)(2,3);new Set([1,2]);new Map([[1,2]]);({...{a:1}});\`\${1}a\`;
    set("k",[1,{a:2}]);get("k");has("k");log([1]);send({message:"m"});`;
const REPORT = 'busy=false;var out="",s;for(s in seen)out+=s+" ";return out';

describe('native depth captured primitives', function () {
    this.timeout(60000);

    // Reads the language itself makes of these programs: the array iterator of a spread
    // or a collection, the adders a collection constructor calls, and ToPrimitive.
    const LANGUAGE = new Set(['ArrayIterator.next', 'Map.prototype.set', 'Set.prototype.add']);

    it('reaches no function a contract replaced from a wrapper or a host call', async function () {
        const vm = createVM({ maxCpuTimeMs: 30000 });
        vm.beginBlock();
        try {
            const result = await execute(vm, 'module.exports=function(xchain){' + RECORDERS + STEPS + REPORT + '};',
                { network: 'regtest', blockContext: BLOCK });
            assert.strictEqual(result.success, true, result.error);
            const reached = JSON.parse(result.returnValue).split(' ').filter((name) => name && !LANGUAGE.has(name));
            assert.deepStrictEqual(reached, []);
        } finally { vm.endBlock(); }
    });
});
