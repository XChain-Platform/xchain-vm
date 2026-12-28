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

// Programs that nest past what a native stack holds, and the one end every host must
// give.
const MAKERS = 'function txt(d){return "[".repeat(d)+"]".repeat(d)}' +
    'function arr(d){var a=[];for(var i=1;i<d;i++)a=[a];return a}';
const FAULT = 'out_of_stack: maximum call depth exceeded';

const LADDERS = {
    parse: (d) => `JSON.parse(txt(${d}));return 1`,
    reviver: (d) => `JSON.parse(txt(${d}),function(k,v){return v});return 1`,
    reviverOfObject: (d) => `JSON.parse({toString:function(){return txt(${d})}},function(k,v){return v});return 1`,
    reviverInsert: (d) => `JSON.parse('{"a":0,"b":0}',function(k,v){if(k==="a")this.b=arr(${d}-1);return v});return 1`,
    stringify: (d) => `JSON.stringify(arr(${d}));return 1`,
    stringifyToJSON: (d) => `JSON.stringify({toJSON:function(){return arr(${d})}});return 1`,
    stringifyReplacer: (d) => `JSON.stringify(arr(${d}),function(k,v){return v});return 1`,
    join: (d) => `arr(${d}).join();return 1`,
    text: (d) => `""+arr(${d});return 1`,
    flat: (d) => `arr(${d}).flat(Infinity);return 1`,
    flatInherited: (d) => `[].flat.call(Object.create({0:arr(${d}-1),length:1}),Infinity);return 1`,
    stateSet: (d) => `xchain.state.set("k",arr(${d}));return 1`,
    log: (d) => `xchain.log(arr(${d}));return 1`,
    emission: (d) => `xchain.emit.broadcast({message:arr(${d}-1)});return 1`,
    returned: (d) => `return arr(${d})`,
};

// Builtins that reach each other with no contract function in between.
const CHAINS = {
    join: 'o={toString:[].join.bind([o])}',
    concat: 'o={toString:String.prototype.concat.bind("",o)}',
    charCodeAt: 'o={valueOf:String.prototype.charCodeAt.bind("a",o)}',
    replace: 'o={toString:String.prototype.replace.bind("a","a",o)}',
    errorText: 'o={toString:Error.prototype.toString.bind({name:o,message:""})}',
    encode: 'o={toString:encodeURIComponent.bind(null,o)}',
    symbolFor: 'o={toString:Symbol.for.bind(null,o)}',
    call: 'o={toString:CALL.bind(String,null,o)}',
    sort: 'o=[].sort.bind([1,2],callback(o))',
    every: 'o=[].every.bind([1],callback(o))',
    reviver: 'o=JSON.parse.bind(JSON,"1",callback(o))',
};
const chain = (step, n) => `function callback(o){return typeof o==="function"?o:function(){return 0}}var CALL=Object.getPrototypeOf(function(){}).call,o="a";for(var i=0;i<${n};i++)${step};` +
    'if(typeof o==="function")o();else{try{String(o)}catch(e){}try{+o}catch(e){}}return 1';

const REPORTED = {
    replacedCharCodeAt: ['String.prototype.charCodeAt=function(){return 65};JSON.parse(txt(2200),function(k,v){return v});return "ok"', FAULT],
    replacedJSON: ['var J=JSON,A=txt(5500);globalThis.JSON={stringify:function(){return "[\\"k\\","+A+"]"},parse:J.parse};' +
        'var out;try{xchain.state.set("k",1);out="stored"}catch(e){out="caught"}globalThis.JSON=J;return out', 'ok "stored"'],
    replacedArguments: ['var J=JSON;globalThis.JSON={stringify:function(){return "{\\"0\\":\\"k\\",\\"length\\":115000}"},parse:J.parse};' +
        'var out;try{out="ok "+xchain.state.has("k")}catch(e){out="caught"}globalThis.JSON=J;return out', 'ok "ok false"'],
    replacedArrayToJSON: ['Array.prototype.toJSON=function(){return {length:120000}};var o;try{o="ok "+xchain.state.has("k")}catch(e){o="caught"}' +
        'delete Array.prototype.toJSON;return o', 'ok "ok false"'],
};

module.exports = { MAKERS, FAULT, LADDERS, CHAINS, chain, REPORTED };
