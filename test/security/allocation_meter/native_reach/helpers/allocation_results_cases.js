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
 * Results a native sizes from a contract value. Each hole builds the same thing as its
 * clean twin by a route that reads the value differently from the charge.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { REFUSED, paidLike, paidOver } = require('./checks.js');

const COPIES = 20;
const repeat = (setup, each) => setup + ';var K=[];for(var i=0;i<' + COPIES + ';i++){' + each + '}return K.length;';
const pair = (program, hole, clean) => ({ hole: program(hole), clean: program(clean) });

const errorText = (n) => repeat('var big="x".repeat(' + n + '),e=new Error("m");e.message={toString:function(){return big}}', 'K.push(e.toString())');

module.exports = [
    { title: 'charges an ArrayBuffer length given as text', check: paidLike,
        programs: pair((n) => repeat('', 'K.push(new ArrayBuffer(' + n + '))'), '"20000"', '20000') },
    { title: 'charges a spread of a function that holds index keys', check: paidLike,
        programs: pair((f) => repeat('var f=' + f + ';f[1020]=1', 'K.push({...f,m(){}})'), 'function(){}', '{}') },
    { title: 'charges a rest copy of a function that holds index keys', check: paidLike,
        programs: pair((f) => repeat('var f=' + f + ';f[1020]=1', 'var {...r}=f;K.push(r)'), 'function(){}', '{}') },
    { title: 'charges Object.assign for a length an earlier getter adds', check: paidLike,
        programs: pair((first) => repeat('', 'var s={};' + first + 'K.push(Object.assign([],{get a(){s.length=5000;return 1}},s))'),
            '', 's.length=5000;') },
    { title: 'charges Object.assign for an index an earlier getter adds', check: paidLike,
        programs: pair((first) => repeat('var s={};s[1020]=1', first + 'K.push(Object.assign({},{get a(){s[1020]=1;return 1}},s))'),
            'delete s[1020];', 's[1020]=1;') },
    { title: 'charges a rest copy for an index an earlier default adds', check: paidLike,
        programs: pair((first) => repeat('var x={};x[1020]=1', first + 'var {a=(x[1020]=1),...r}=x;K.push(r)'),
            'delete x[1020];', 'x[1020]=1;') },
    { title: 'charges Object.fromEntries for the key of a plain object entry', check: paidLike,
        programs: pair((entry) => repeat('var A=[' + entry + ']', 'K.push(Object.fromEntries(A))'), '{0:"1020",1:1}', '["1020",1]') },
    { title: 'charges Object.fromEntries for a key behind a getter', check: paidLike,
        programs: pair((entry) => repeat('var A=[' + entry + ']', 'K.push(Object.fromEntries(A))'), '{get 0(){return "1020"},1:1}', '["1020",1]') },
    { title: 'charges Error toString for text an object message returns', check: paidOver(COPIES * 4900),
        programs: pair(errorText, 5000, 1) },
    // The walk lists every index of the view, a slot of 8 bytes each, before its first call.
    // Making the view costs its 2000 bytes once; the program it is compared with walks one index.
    { title: 'charges the reviver walk for the keys of a view the reviver places', check: paidOver(2000 + 5 * 1999 * 2),
        programs: pair((n) => 'var p=new Uint8Array(' + n + ');for(var i=0;i<5;i++)try{JSON.parse("[0,0]",function(k,v){' +
            'if(this===p)throw 7;if(k==="0")this[1]=p;return v})}catch(e){if(e!==7)return "refused: "+e.message}return 1;', 2000, 1) },
    // An array of one slot and a property for each group past the first.
    { title: 'charges groups a callback made before it threw', check: paidOver(998 * 12),
        programs: pair((n) => 'try{Object.groupBy(Array(1000).fill(1),function(v,i){if(i===999)throw 7;return "k"+(i%' + n +
            ')})}catch(e){if(e!==7)return "refused: "+e.message}return 1;', 5000, 1) },
    { title: 'charges Map groups a callback made before it threw', check: paidOver(998 * 12),
        programs: pair((n) => 'try{Map.groupBy(Array(1000).fill(1),function(v,i){if(i===999)throw 7;return "k"+(i%' + n +
            ')})}catch(e){if(e!==7)return "refused: "+e.message}return 1;', 5000, 1) },
    { title: 'charges entries put in the harness source table by hand', check: paidOver(1000 * 6),
        programs: pair((call) => 'var g=globalThis["__obj"+"spreadmeter"],p=Object.entries(Array(1000).fill(1));try{' + call +
            '}' + REFUSED + 'return 1;', 'g(p,2)', 'p.length') },
];
