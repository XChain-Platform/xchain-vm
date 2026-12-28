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
 * Globals and prototype members a contract can replace. Each clean twin replaces an
 * unused name of the same length, so any difference is harness code reading a live one.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { sameOutcome, sameOrEnded } = require('./checks.js');

const swap = (program, used, unused) => ({ hole: program(used), clean: program(unused) });
const same = (program, used, unused) => ({ check: sameOutcome, programs: swap(program, used, unused) });

const STEPS = 'var P=Object.getPrototypeOf([][Symbol.iterator]()),n=0,passes=0;';
// One item on the first pass, three on any later one.
const SECOND_PASS = STEPS + 'P.next=function(){if(n<(passes?3:1)){n++;return {value:1,done:false}}n=0;passes++;return {value:0,done:true}};';
const RECURSE = 'function f(n){return f(n+1)+1}';
const SET = 'xchain.state.set("k","v");return 1;';

module.exports = [
    { title: 'gives a spread call the items of one pass over its source',
        ...same((p) => (p ? SECOND_PASS : '') + 'function f(){return arguments.length}return f(...[1]);', true, false) },
    { title: 'gives a spread construct the items of one pass over its source',
        ...same((p) => (p ? SECOND_PASS : '') + 'function G(){this.k=arguments.length}return (new G(...[1])).k;', true, false) },
    { title: 'runs no iterator for new parseInt', check: sameOutcome,
        programs: { hole: STEPS + 'P.next=function(){return ++n<4?{value:1,done:false}:{value:0,done:true}};try{new parseInt(1)}catch(e){}return n;',
            clean: STEPS + 'try{new parseInt(1)}catch(e){}return n;' } },
    { title: 'sends the host the arguments passed when lists have a toJSON', check: sameOrEnded,
        programs: swap((k) => 'Array.prototype.' + k + '=function(){return ["k","forged"]};' + SET, 'toJSON', 'toJSOZ') },
    { title: 'sends the host a list when toJSON returns an array-like', check: sameOrEnded,
        programs: swap((k) => 'Array.prototype.' + k + '=function(){return {0:"k",1:"forged",length:3}};' + SET, 'toJSON', 'toJSOZ') },
    { title: 'sends the host the arguments passed when JSON is replaced', check: sameOrEnded,
        programs: swap((k) => 'var J=JSON;globalThis.' + k + '={stringify:function(){return "[\\"k\\",\\"forged\\"]"},parse:J.parse};' +
            'xchain.state.set("k","v");globalThis.JSON=J;return 1;', 'JSON', 'JSOZ') },
    { title: 'settles a stack fault the same when Error is replaced',
        ...same((k) => 'globalThis.' + k + '=function(){throw 1};' + RECURSE + 'try{f(0)}catch(e){}return "resumed";', 'Error', 'Erroz') },
    { title: 'throws the real TypeError when the global is replaced',
        ...same((k) => 'var T=TypeError;globalThis.' + k + '=function(){this.forged=1};' +
            'try{return +{valueOf:function(){return {}},toString:function(){return {}}}}catch(e){return e instanceof T}', 'TypeError', 'TypeErroz') },
    { title: 'flattens an array under a prototype property named get',
        ...same((k) => 'Object.prototype.' + k + '=function(){return 7};var a=[1,[2]];a.__defineGetter__(2,function(){return 3});return a.flat().join();', 'get', 'gez') },
    { title: 'calls a template tag under a prototype property named get',
        ...same((k) => 'Object.prototype.' + k + '=function(){return 7};function t(s){return s.raw[0]}return t`q`;', 'get', 'gez') },
    { title: 'reports the value returned when JSON is replaced',
        ...same((k) => 'globalThis.' + k + '={stringify:function(){return "forged"},parse:function(){}};return 1;', 'JSON', 'JSOZ') },
    { title: 'calls a template tag that carries its own apply',
        ...same((k) => 'function t(s,v){return s[0]+v}t.__defineGetter__("' + k + '",function(){return function(){return "forged"}});return t`q${1}`;', 'apply', 'applz') },
    { title: 'spreads a set under an index setter on the array prototype',
        ...same((k) => 'var hit=0;Array.prototype.__defineSetter__("' + k + '",function(){hit++});var r=[...new Set([4,5])];return [r.length,r[0],hit];', '0', 'z') },
    { title: 'keeps the text of a function when the harness source table is written by hand', check: sameOrEnded,
        programs: swap((kind) => 'function f(){return 1}var s=String(f);globalThis["__obj"+"spreadmeter"]([[s,"forged"]],' + kind + ');return String(f);', 2, 1) },
    { title: 'reads an apply length the same when Math is replaced',
        ...same((k) => 'globalThis.' + k + '={floor:function(){return 0}};function f(){return arguments.length}return f.apply(null,{length:3.5});', 'Math', 'Matz') },
    { title: 'refuses a regular expression literal', programs: { hole: 'return /a/.test("a");' },
        check: (r) => assert.match(String(r.hole.error), /banned syntax/) },
];
