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
 * How the allocation sweep drives each function of the price table
 * The generated allocation sweep: one row per function, form and size
 *
 * Every price table entry becomes rows that keep each result in a global array
 * until the gas runs out: sixty calls in one array literal (the least gas a
 * holder can cost), one and four calls per step, small and large inputs, and
 * for each entry the shared wrapper charges, the call, apply and bind forms.
 * Reflect.apply has no row because Reflect is stripped (price_table.test.js
 * checks it). Syntax that allocates without a call is listed in SYNTAX with the
 * charge that covers it.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { PRICE_TABLE } = require('../../../../src/index/armed_harness/allocation_surface/price_table.js');
const { SEEDS } = require('./surface_walk.js');
const { EXERCISES, setupFor } = require('./sweep_exercises.js');

const ROOTS = new Map([...SEEDS, ['proto(Function.prototype)', 'Object.prototype']]);
const DENSE = 60;
// Functions a direct call on their receiver would not reach.
const CALL_ONLY = ['arguments[Symbol.iterator]', 'proto(Function.prototype).valueOf'];
// Functions that always throw here (toLocaleString is stripped from what the first of
// these calls); the error each call throws is kept.
const ALWAYS_THROWS = ['TypedArray.prototype.toLocaleString', 'TypedArray', 'globalThis.Iterator'];

// [kind, holder expression, key expression] of a surface path.
function locate(path) {
    const kind = path.startsWith('get ') ? 'get' : (path.startsWith('set ') ? 'set' : 'value');
    const name = kind === 'value' ? path : path.slice(4);
    if (ROOTS.has(name)) return [kind, ROOTS.get(name), null];
    const symbol = /^(.*)\[(Symbol\.\w+)\]$/.exec(name);
    const holder = symbol ? symbol[1] : name.slice(0, name.lastIndexOf('.'));
    const key = symbol ? symbol[2] : JSON.stringify(name.slice(name.lastIndexOf('.') + 1));
    if (ROOTS.has(holder)) return [kind, ROOTS.get(holder), key];
    return [kind, holder, key];
}

// The function itself, as an expression a contract can write.
function functionExpression(path) {
    const [kind, holder, key] = locate(path);
    if (key === null) return holder;
    return kind === 'value' ? '(' + holder + ')[' + key + ']'
        : 'Object.getOwnPropertyDescriptor(' + holder + ',' + key + ').' + kind;
}

function callIn(form, path, [receiver, args]) {
    const [kind, holder, key] = locate(path);
    if (form === 'direct') {
        if (receiver === 'new') return 'new f(' + args + ')';
        const on = receiver === 'none' ? holder : receiver;
        if (key === null) return 'f(' + args + ')';
        if (kind === 'get') return '(' + on + ')[' + key + ']';
        if (kind === 'set') return '(' + on + ')[' + key + ']=' + args;
        return '(' + on + ')[' + key + '](' + args + ')';
    }
    const self = receiver === 'none' ? 'undefined' : receiver;
    if (form === 'call') return 'f.call(' + self + (args ? ',' + args : '') + ')';
    if (form === 'apply') return 'f.apply(' + self + ',' + (args.includes('#') || args.startsWith('{') ? '[' + args + ']' : 'fa') + ')';
    return args === '' || !args.includes('#') ? 'fb()' : 'fb(' + args + ')';
}

function row(path, form, size, count) {
    const exercise = EXERCISES.get(path)[size];
    const call = callIn(form, path, exercise);
    const [receiver, args] = exercise;
    const pre = ('var f=' + functionExpression(path) + ';' + (form === 'apply' ? 'var fa=[' + args + '];' : '') +
        (form === 'bind' ? 'var fb=f.bind(' + (receiver === 'none' ? 'undefined' : receiver) +
            (args && !args.includes('#') ? ',' + args : '') + ');' : '')).replace(/#/g, 'q++');
    const calls = Array(count).fill(call.replace(/#/g, 'q++')).join(',');
    const step = 'a.push(' + (count === DENSE ? '[' + calls + ']' : calls) + ')';
    // A host call may refuse its arguments; the error it throws is kept instead.
    const guarded = path.startsWith('globalThis.xchain.') || ALWAYS_THROWS.includes(path) ? 'try{' + step + '}catch(e){a.push(e)}' : step;
    return { name: path + ' ' + form + ' ' + size + ' x' + count, setup: setupFor(pre + step) + 'var q=1;' + pre, step: guarded,
        refused: PRICE_TABLE.get(path).class === 'refused' };
}

function functionRows() {
    const rows = [];
    for (const [path, price] of PRICE_TABLE) {
        const both = EXERCISES.get(path).large !== null;
        const direct = CALL_ONLY.includes(path) ? 'call' : 'direct';
        rows.push(row(path, direct, 'small', DENSE));
        if (both) rows.push(row(path, direct, 'large', 1));
        if (price.class === 'none' || price.by === 'host') continue;
        rows.push(row(path, direct, 'small', 1), row(path, direct, 'small', 4));
        if (both) rows.push(row(path, direct, 'large', 4));
        if (price.by === 'syntax') continue;
        // A buffer bound to transfer can be transferred only once.
        const forms = /\.transfer/.test(path) ? ['call', 'apply'] : ['call', 'apply', 'bind'];
        for (const form of forms) rows.push(row(path, form, 'small', DENSE));
        if (both && !price.by) for (const form of forms) rows.push(row(path, form, 'large', 1));
    }
    return rows;
}

const many = (text, n) => Array(n || DENSE).fill(text).join(',');
const WIDE = '{' + Array.from({ length: 684 }, (_, j) => 'p' + j + ':1').join(',') + '}';
const GROW = 'var big="\\u0800".repeat(20000),tpl=Array(4000).fill(1),i0=0;';
// Syntax that allocates: [name, what charges it, setup, step].
const SYNTAX = [
    ['object literal', '64 + 24 per property', '', 'a.push([' + many('{}') + '])'],
    ['object literal with a prototype', '64 + 24 per property', '', 'a.push([' + many('{__proto__:{}}') + '])'],
    ['array literal', '64 + 8 per element', '', 'a.push([' + many('[]') + '])'],
    ['array literal holes', '64 + 8 per element', '', 'a.push([' + many('[,,,,]') + '])'],
    ['computed index key', '8 per element of the gap', 'var ck=1000;', 'a.push({[ck]:i})'],
    ['computed long name', '1 per character', GROW, 'a.push({[big+i]:function(){}})'],
    ['symbol name', '1 per character of the description', GROW, 'a.push({[Symbol(big)]:function(){}})'],
    ['accessor literal', '64 + 88 per accessor', '', 'a.push([' + many('{get x(){return 1},set x(v){}}') + '])'],
    ['function expression', '64', '', 'a.push([' + many('function(){}') + '])'],
    ['function prototype', '64, then 64 + 8 for the write', '', 'var h=function(){};h.prototype.x=1;a.push(h)'],
    ['arrow function', '64', '', 'a.push([' + many('()=>1') + '])'],
    ['class expression', '192 + 64 per member', '', 'a.push([' + many('class{m(){}}', 10) + '])'],
    ['empty class', '192', '', 'a.push([' + many('class{}', 20) + '])'],
    ['derived class', '192 + 64 per member', 'class K{}', 'a.push([' + many('class extends K{static m(){}get x(){return 1}}', 10) + '])'],
    ['class declaration', '192 + 64 per member', '', 'class Q{m(){}}a.push(Q)'],
    ['captured scope', '64 + 8 per binding', '', 'for(let x=i,y=i,z=i;;){a.push(function(){return x+y+z});break}'],
    ['concat', '64 + 1 per character', GROW, 'a.push(big+i)'],
    ['concat read by index', '64 + 1 per character', GROW, 'var s=big+i;s[0];a.push(s)'],
    ['concat used as a key', '64 + 1 per character', GROW + 'var o={};', 'var s=big+i;o[s];a.push(s)'],
    ['concat compared', '64 + 1 per character', GROW, 'var s=big+i,t=big+i;s===t;a.push(s,t)'],
    ['short concat', '64 + 1 per character', 'var sm="\\u0800a";', 'a.push([' + many('sm+i') + '])'],
    ['compound member concat', '136 + 1 per character', GROW + 'var o={};', 'o.x=big;o.x+=i;o.x[0];a.push(o.x)'],
    ['template', '64 + 8 per part + 1 per character', GROW, 'var s=`${big}${i}`;s[0];a.push(s)'],
    ['short template', '64 + 8 per part + 1 per character', '', 'a.push([' + many('`\\u0800${i}`') + '])'],
    ['tagged template', '64 + 16 per string + 8 per value', 'function tag(s){return s}', 'a.push([' + many('tag`a${i}b`') + '])'],
    ['array spread', '40 + 8 per element', GROW, 'a.push([...tpl])'],
    ['short array spread', '40 + 8 per element', 'var one=[1];', 'a.push([' + many('[...one]') + '])'],
    ['spread of a contract iterator', '8 per element', 'var gi={[Symbol.iterator]:function(){var k=0;return {next:function(){return {done:k++>2000,value:k}}}}};', 'a.push([...gi])'],
    ['object spread', '24 per key', 'var o={};for(var j=0;j<128;j++)o["k"+j]=j;', 'a.push({...o})'],
    ['object spread beside a method', '24 per key', 'var o={};for(var j=0;j<128;j++)o["k"+j]=j;', 'a.push({...o,m(){}})'],
    ['call spread', '8 per argument', GROW + 'function ag(){return arguments}', 'a.push(ag(...tpl))'],
    ['array rest', '8 per element', GROW, 'var [x,...r]=tpl;a.push(r)'],
    ['object rest', '24 per key', 'var o={};for(var j=0;j<128;j++)o["k"+j]=j;', 'var {k0,...r}=o;a.push(r)'],
    ['array destructuring', '8 per step of the iterator', '', 'var [x,y]=[i,i];a.push(x)'],
    ['arguments object', '96 + 24 per argument', 'function ag(){return arguments}', 'a.push([' + many('ag()') + '])'],
    ['arguments moved to a dictionary', '96 + 24 per argument', GROW + 'function ag(p){delete arguments[1];return arguments}', 'a.push(ag.apply(null,tpl))'],
    ['arguments in a default value', '96 + 24 per argument', 'function ag(x=arguments){return x}', 'a.push([' + many('ag(undefined,1,2)') + '])'],
    ['arguments iterator', '8', 'function ag(){return arguments[Symbol.iterator]}var v=ag();', 'a.push([' + many('v.call(a)') + '])'],
    ['fn.arguments by a computed key', '96 + 24 per argument', 'var kk="argu"+"ments";function g(){return g[kk]}', 'a.push(g(' + many('1') + '))'],
    ['fn.arguments by a pattern', '96 + 24 per argument there can be', 'function g(){var {arguments:x}=g;return x}', 'a.push(g(' + many('1') + '))'],
    ['fn.arguments by an optional chain', '96 + 24 per argument there can be', 'function g(){return g?.arguments}', 'a.push(g(' + many('1') + '))'],
    ['fn.arguments by a descriptor', '96 + 24 per argument', 'function g(){return Object.getOwnPropertyDescriptor(g,"arguments")}', 'a.push(g(' + many('1') + '))'],
    ['caught engine error', '65 + 1 per message character', '', 'try{null.x}catch(e){a.push(e)}'],
    ['caught error naming a long key', '65 + 1 per message character', GROW, 'try{null[big]}catch(e){a.push(e);e.message[0]}'],
    ['error kept by finally', '65 + 1 per message character', 'function t(){try{null.x}finally{}}', 'try{t()}catch(e){a.push(e)}'],
    ['instance', '64 + 8 per argument', 'function C(){this.x=1}', 'a.push([' + many('new C') + '])'],
    ['class instance', '64 + 8 per argument', 'class K{constructor(){this.x=1}}class L extends K{}', 'a.push([' + many('new L') + '])'],
    // The first instance sets how many fields every later one has room for.
    ['instance with room for many fields', '64 + 8 per argument',
        'function Z(z){if(z===1){' + Array.from({ length: 250 }, (_, j) => 'this.p' + j + '=1').join(';') + '}}globalThis.z=new Z(1);', 'a.push([' + many('Array.of.call(Z)', 100) + '])'],
    ['derived array', '64 + 8 per argument', 'class L extends Array{}', 'a.push([' + many('new L') + '])'],
    ['derived error', '64 + 64', 'class L extends Error{}', 'a.push([' + many('new L') + '])'],
    // A delete, or use as a prototype, moves properties to a dictionary that takes up to
    // nine words for each; 684 is one more than the last size a smaller table holds.
    ['delete from a literal', '24 per property', '', 'var o=' + WIDE + ';delete o.p0;a.push(o)'],
    ['delete from a spread copy', '24 per key', 'var b=' + WIDE + ';', 'var o={...b};delete o.p0;a.push(o)'],
    ['wide literal as a prototype', '24 per property', '', 'a.push({__proto__:' + WIDE + '})'],
    ['unique key on a wide literal', '24 per property', '', 'var o=' + WIDE + ';o["x"+i]=1;a.push(o)'],
    ['name read off a bound function', '40 + 1 per character of the name', GROW + 'var f=({[big]:function(){}})[big];',
        'var b=f.bind(null);b.name[0];a.push(b,b.name)'],
    ['named write', '64 + 8', 'var o=globalThis.oo={};', 'o["k"+i]=i'],
    ['index write', '8 per element of the gap', '', 'var b=[];b[1000]=i;a.push(b)'],
    ['index write that turns an array sparse', '8 per element of the gap + 16 per element held', GROW, 'var b=tpl.slice();b[b.length+2000]=1;a.push(b)'],
    ['index write that turns a long array sparse', '8 per element of the gap + 16 per element held', 'var t=Array(22000).fill(1);', 'var b=t.slice();b[b.length+2000]=1;a.push(b)'],
    ['length write', '8 per element', '', 'var b=[];b.length=16000;a.push(b)'],
    ['for of', '8 per step', GROW, 'for(var x of tpl)a.push(x)'],
    ['for of entries', '24 per step', GROW, 'for(var x of tpl.entries())a.push(x)'],
    ['for in keys', '16 per key', 'var t=Array(20000).fill(1);', 'for(var x in t){a.push(x);if(a.length%500===0)break}'],
    ['for in with an early exit', '16 per key', 'var t=Array(20000).fill(1);', 'for(var x in t)break'],
    ['string index', 'the slot that keeps the character', 'var s="\\u0800\\u0801";', 'a.push([' + many('s[1]') + '])'],
    ['number results', 'the slot that keeps the number', 'var x=1.5;', 'a.push({},[' + many('x*i') + '])'],
    ['primitive receiver', '64 + 8 for the call it is kept by', 'Number.prototype.me=function(){return this};', 'a.push([' + many('(5).me()') + '])'],
];
const syntaxRows = () => SYNTAX.map(([name, , setup, step]) => ({ name: 'syntax ' + name, setup, step }));

module.exports = { functionRows, syntaxRows, functionExpression, callIn, locate, SYNTAX, DENSE, CALL_ONLY };
