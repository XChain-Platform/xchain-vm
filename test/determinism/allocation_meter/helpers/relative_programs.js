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
 * Every native that takes a contract's object, given one of each awkward shape
 *
 * usage: node relative_programs.js <part> <parts> [network]
 * Each program keeps what one call returns until it ends. The shapes: elements far
 * apart, getters, a value that changes between reads, inherited, frozen, and symbol keys.
 * Proxy, Reflect and RegExp are not reachable, so no program names them.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { runBody } = require('./copy_programs.js');

const NAME = 'Symbol("x".repeat(3000))';
// s is an object that also reads as an array-like of 2561 elements.
const OBJECTS = {
    sparse: 'var s={1020:1,2560:1,length:2561};',
    getter: 'var s={get 1020(){return 1},get 2560(){return 1},get length(){return 2561}};',
    changing: 'var n=0,s={get length(){return n++%2?2561:1},get 1020(){return n++},0:1,2560:1};',
    inherited: 'var s=Object.create({0:1,1020:1,2560:1,length:2561});',
    frozen: 'var s=Object.freeze({1020:1,2560:1,length:2561});',
    symbols: 'var s={[' + NAME + ']:1,1020:1,2560:1,length:2561,[Symbol.isConcatSpreadable]:true};',
};
// e is an iterable of two entries whose keys are far apart.
const ENTRIES = {
    sparse: 'var e=[["1020",1],["2560",1]];',
    getter: 'var e=[{get 0(){return 1020},get 1(){return 1}},{get 0(){return 2560},1:1}];',
    changing: 'var n=0,e=[{get 0(){return n++%2?1020:2560},1:1},{get 0(){return n++%2?2560:1020},1:1}];',
    inherited: 'var e=[Object.create({0:"1020",1:1}),Object.create({0:"2560",1:1})];',
    frozen: 'var e=Object.freeze([Object.freeze(["1020",1]),Object.freeze(["2560",1])]);',
    symbols: 'var y=' + NAME + ',e=[[y,1],["2560",1]];',
};
// t converts to a string of 60,000 characters.
const TEXTS = {
    getter: 'var b="x".repeat(60000),t={get toString(){return function(){return b}}};',
    changing: 'var b="x".repeat(60000),n=0,t={toString:function(){return n++%2?b:"x"}};',
    inherited: 'var b="x".repeat(60000),t=Object.create({toString:function(){return b}});',
    frozen: 'var b="x".repeat(60000),t=Object.freeze({toString:function(){return b}});',
};
const on = (names, args) => names.split(' ').map((n) => 'Array.prototype.' + n + '.call(s' + (args ? ',' + args : '') + ')');

const OBJECT_CALLS = [
    ...'keys values entries getOwnPropertyNames getOwnPropertySymbols getOwnPropertyDescriptors'.split(' ').map((n) => 'Object.' + n + '(s)'),
    'Object.assign({},s)', 'Object.assign([],s)', '({...s})', '(function(){var {...r}=s;return r})()', 'JSON.stringify(s)', 'JSON.stringify([s,s,s])',
    'JSON.stringify({a:1},s)', 'JSON.parse("[1,2]",function(k,v){return k===""?v:s})', 'JSON.parse("[1,2]",function(k,v){this[1]=s;return v})',
    'Array.from(s)', 'Array.of(s,s)', '[].concat(s,s)', '[s,[s]].flat(2)', '[s].join()', 'String.raw({raw:s},1)', '(function(){return arguments}).apply(null,s)',
    ...on('slice toReversed toSorted join flat'), ...on('splice toSpliced', '0,1'), ...on('map', 'Number'), ...on('filter', 'function(){return true}'),
    ...on('flatMap', 'function(){return [1,2]}'), ...on('with', '1,1'), ...on('fill', '1'), ...on('push unshift', '1'), ...on('reverse sort shift'), ...on('copyWithin', '0,1000'),
    'new Uint8Array(s)', 'Uint32Array.from(s)', '[].concat(Object.setPrototypeOf([1],s),s)', 'new Set([1]).union({size:2,has:s.hasOwnProperty,keys:function(){return Array.prototype.values.call(s)}})',
];
const ENTRY_CALLS = [
    'Object.fromEntries(e)', 'Object.fromEntries(e.values())', 'new Map(e)', 'new Set(e)', 'Object.groupBy(e,function(v){return v[0]})', 'Map.groupBy(e,function(v){return v[0]})',
    'Array.from(e,function(v){return [v[0],v[1]]})', 'e.values().toArray()', '[...e]', 'new AggregateError(e)', 'Object.fromEntries(new Map(e))', 'e.values().map(Array).toArray()',
];
const TEXT_CALLS = [
    ...'slice substring substr padEnd padStart'.split(' ').map((n) => 'String.prototype.' + n + '.call(t,1)'), '"x".padEnd(60000,t)', '"x".replace("x",t)', '"xx".replaceAll("x",t)',
    '"x".concat(t,t)', 'String.prototype.split.call(t,"")', 'String.prototype.toUpperCase.call(t)', 'String.prototype.trim.call(t)', 'String.prototype.big.call(t)', '"x".link(t)',
    'encodeURIComponent(t)', 'escape(t)', 'Symbol(t)', 'Symbol.for(t)', 'new Error(t)', '[t,t].join()', 'JSON.rawJSON("\\""+t+"\\"")', '({[t]:1})',
    'Error.prototype.toString.call({name:t,message:t})', 'Object.prototype.toString.call({[Symbol.toStringTag]:b})', '""+t',
];

const RELATIVES = {};
for (const [shapes, calls] of [[OBJECTS, OBJECT_CALLS], [ENTRIES, ENTRY_CALLS], [TEXTS, TEXT_CALLS]])
    for (const [shape, setup] of Object.entries(shapes)) for (const call of calls)
        RELATIVES[shape + ' ' + call] = setup + 'var K=globalThis.keepAlive=[];for(;;)K[K.length]=' + call;

module.exports = { RELATIVES };

if (require.main === module) (async () => {
    const [part, parts] = process.argv.slice(2, 4).map(Number);
    for (const [name, body] of Object.entries(RELATIVES).filter((_, i) => i % parts === part))
        process.stdout.write('\n' + JSON.stringify(await runBody(name, body, process.argv[4])) + '\n');
})().catch((e) => { process.stderr.write(e.stack + '\n'); process.exitCode = 1; });
