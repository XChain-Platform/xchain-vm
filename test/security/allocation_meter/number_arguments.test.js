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
 * Every way a contract can touch .caller finds only what the contract wrote
 *
 * An argument a native converts to a number pays for its text
 *
 * Each row below is run with a long numeric text and with a short one. The long one costs
 * more by its length for each time it is converted, which is what a unary plus on it costs.
 * A row that measures an object first converts its length twice and pays for both. The
 * results, the errors and the order in which arguments are converted are those of the same
 * program outside the harness.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const nodeVm = require('vm');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');
const select = require('../../../src/index/armed_harness/select.js');
const allocationRule = require('../../../src/index/armed_harness/allocation_meter.js');

const LENGTH = 3000, BLOCK = { height: 0, timestamp: 1900000000, hash: 'number-arguments' };
const LIST = 'var a=[1,2,3,4];', LIKE = 'var o={length:s,0:1},A=Array.prototype;', VIEW = 'var u=new Uint8Array(4);', BUFFER = 'var b=new ArrayBuffer(16),d=new DataView(b);';
const HEIR = 'var u=Object.create(new Uint8Array(1)),k=9;', SIZED_VIEW = 'var o=new DataView(new ArrayBuffer(1)),A=Array.prototype;o.length=s;', FROZEN = 'var a=Object.freeze([1,2,3]);';
const OVER = 'function over(a){return Object.setPrototypeOf(a,new Uint8Array(1))}var A=Array.prototype;';

// What a row sets up, and its steps. s is the text. A step after a number converts that often.
const ROWS = [
    ['', ['+s', 'Number(s)', '"xy".repeat(s)', 'new ArrayBuffer(1).transfer(s)', '[1].values().drop(s)']],
    ['', ['at', 'charAt', 'charCodeAt', 'codePointAt', 'slice', 'substring', 'substr', 'padStart', 'padEnd'].map((m) => '"xy".' + m + '(s)')],
    ['', ['slice', 'substring', 'substr'].map((m) => '"xy".' + m + '(0,s)')],
    ['', ['indexOf', 'lastIndexOf', 'includes', 'startsWith', 'endsWith', 'split'].map((m) => '"xy".' + m + '("y",s)')],
    ['', ['String.fromCharCode(s)', 'String.fromCharCode(65,66,65,66,s)', 'String.fromCodePoint(s)', 'String.fromCodePoint(65,66,65,66,s)']],
    ['', ['(5).toFixed(s)', '(5).toExponential(s)', '(5).toPrecision(s)', '[1].values().take(s)', 2, '"xy".substr(s,s)']],
    ['var r=s.slice(1)+"6";', ['(5).toString(r)', 'parseInt("5",r)', 'Number.parseInt("5",r)']],
    [LIST, ['a.at(s)', 'a.slice(s)', 'a.slice(0,s)', 'a.splice(s,0)', 'a.splice(9,s)', 'a.toSpliced(s,0)', 'a.toSpliced(0,s)', 'a.with(s,1)', 'a.fill(1,s)',
        'a.fill(1,0,s)', 'a.copyWithin(s,0)', 'a.copyWithin(0,s)', 'a.copyWithin(0,0,s)', 'a.indexOf(9,s)', 'a.lastIndexOf(9,s)', 'a.includes(9,s)', 'a.flat(s)',
        'a.length=s', 'a["length"]=s', '[2,1].sort(function(){return s})', '[2,1].toSorted(function(){return s})']],
    [LIKE, ['A.at.call(o,0)', 'A.pop.call({length:s})', 'A.keys.call(o).next()', 'A.values.call(o).next()', 'A.entries.call(o).next()',
        2, 'A.find.call(o,isNaN)', 2, 'A.findIndex.call(o,isNaN)', 2, 'A.findLast.call(o,isNaN)', 2, 'A.findLastIndex.call(o,isNaN)']],
    [VIEW, ['u.at(s)', 'u.slice(s)', 'u.slice(0,s)', 'u.subarray(s)', 'u.subarray(0,s)', 'u.set([1],s)', 'u.set([s])', 2, 'u.set({length:s})', 'u.fill(s)', 'u.fill(1,s)',
        'u.fill(1,0,s)', 'u.copyWithin(s,0)', 'u.copyWithin(0,s)', 'u.copyWithin(0,0,s)', 'u.with(s,1)', 'u.with(0,s)', 'u.indexOf(9,s)', 'u.lastIndexOf(9,s)', 'u.includes(9,s)',
        4, 'u.map(function(){return s})', 4, 'u.sort(function(){return s})', 4, 'u.toSorted(function(){return s})']],
    [VIEW + 'var k=0,A=Array.prototype;', ['u[0]=s', 'u[k]=s', 'u["0"]=s', 'u[9]=s', 'u[-1]=s', 'u["1.5"]=s', 'u.NaN=s', 'u.Infinity=s', 'Object.assign(u,[s])',
        'try{A.splice.call(u,0,1,s)}catch(e){}', 4, 'A.fill.call(u,s)', 0, 'u.other=s', 0, 'u["01"]=s']],
    [SIZED_VIEW, ['A.keys.call(o).next()', 'A.values.call(o).next()', 'A.entries.call(o).next()', 'A[Symbol.iterator].call(o).next()']],
    [HEIR, ['u[9]=s', 'u[k]=s', 'u[-1]=s', 'u.NaN=s', 'u["1.5"]=s', 'Object.create(u)[9]=s', 'Object.assign(u,{9:s})', '(function(){"use strict";u[k]=s})()', 'Array.prototype.push.call({__proto__:u,length:9},s)',
        0, 'u[0]=s', 0, 'u.other=s', 0, 'Object.assign(u,[s])', 0, 'Object.setPrototypeOf({9:1},u)[9]=s']],
    [OVER, ['A.push.call(over([3,1]),s)', 2, 'A.push.apply(over([3,1]),[s,s])', 'A.unshift.call(over([3,1]),1,0,s)', 'A.reverse.call(over([1,s,,3]))', 'A.shift.call(over([1,,s]))',
        'A.copyWithin.call(over([1,s,,3]),2,1,2)', 'A.fill.call(over([1,,3]),s,1)', 'A.sort.call(over([1,,s]),function(){return 0})', 'A.splice.call(Object.setPrototypeOf([3,1],{__proto__:new Uint8Array(1),constructor:Array}),2,0,s)', 0, 'A.push.call([3,1],s)', 0, 'A.fill.call(over([1,2]),s)']],
    [FROZEN, [0, 'a.length=s', 0, 'a["length"]=s', 0, 'try{Object.assign(a,{length:s})}catch(e){}']],
    ['', ['Uint8Array.of(s)', 'Uint8Array.from([s])', 'Uint8Array.from({length:1,0:s})', 'Uint8Array.from([1],function(){return s})', 'new Uint8Array(s)', 'new Uint8Array([s])',
        'new Uint8Array({length:1,0:s})', 'new ArrayBuffer(s)', 'new ArrayBuffer(1,{maxByteLength:s})']],
    [BUFFER, ['new Uint8Array(b,s)', 'new Uint8Array(b,0,s)', 'b.slice(s)', 'b.slice(0,s)', 'new DataView(b,s)', 'new DataView(b,0,s)',
        ...['Int8', 'Uint8', 'Int16', 'Uint16', 'Int32', 'Uint32'].flatMap((w) => ['d.get' + w + '(s)', 'd.set' + w + '(s,1)', 'd.set' + w + '(0,s)'])]],
];
const STEPS = ROWS.flatMap(([setup, steps]) => steps.map((step, i) => ({ setup, step, times: typeof steps[i - 1] === 'number' ? steps[i - 1] : 1 })).filter((r) => typeof r.step === 'string'));

// One program for each order: X and Y are what a call is given, L is what ran.
const HOOKS = 'var L=[];function V(n,v){return {valueOf:function(){L.push("valueOf "+n);return v},toString:function(){L.push("toString "+n);return "1"}}}' +
    'function P(n,v){var x={};x[Symbol.toPrimitive]=function(h){L.push(n+" "+h);return v};return x}function E(n){return {valueOf:function(){L.push(n);throw new RangeError("mine")}}}' +
    'function run(f){var r;try{r=f()}catch(e){r=e.name+": "+e.message}return JSON.stringify([typeof r==="object"?Object.prototype.toString.call(r):String(r),L])}';
const ORDERS = ['"abc".substr(V(1,"1"),V(2,"1"))', '"abc".indexOf(V(1,"b"),V(2,"1"))', '[1,2,3].slice(E(1),V(2,1))', '[1,2,3].fill(V(1,1),V(2,1),E(3))', '[1,2,3].at("1")', '"abc".at(Symbol.iterator)',
    '[1].indexOf(1,V(1,"0"))', '[].indexOf(1,V(1,"0"))', '[1,2].with(V(1,"1"),V(2,1)).length', '[1].values().take("-1")', '[1].values().take(V(1,"-1"))', '[1].values().take([-1])', '[1].values().take(P(1,"2")).toArray().join()',
    '(5).toFixed("101")', '(5).toString("1")', 'parseInt(V(1,"7"),V(2,"16"))', 'new Uint8Array([1,2]).fill(V(1,"3"),V(2,"1"),V(3,"2")).join()', 'new Uint8Array(new ArrayBuffer(8),"9")',
    'new Uint16Array(new ArrayBuffer(8),"1")', 'new Uint8Array(new ArrayBuffer(8),V(1,"1"),V(2,"99"))', 'new Uint8Array(2).set([V(1,"1"),V(2,"2")],V(3,"0"))', 'new Uint8Array(2).set([V(1,"1")],"-1")',
    'new DataView(new ArrayBuffer(8)).setInt16(V(1,"9"),V(2,"1"))', 'new DataView(new ArrayBuffer(8),V(1,"9"),V(2,"1"))', 'new Uint8Array([V(1,"7"),P(2,"8")]).join()', '(function(){var u=new Uint8Array(2);u[V(1,"1")]=P(2,"9");return u.join()})()',
    '(function(){var u=new Uint8Array(2);u.NaN=E(1);return u.join()})()', '(function(){var u=new Uint8Array(2);u.other=E(1);return u.join()})()', '(function(){var a=[1,2,3];a.length=V(1,"1");return a.join()})()',
    '(function(){var a=[1,2,3];a.length="-1";return a.join()})()', '[3,1,2].sort(function(a,b){return P("c",String(a-b))}).join()', 'new Uint8Array([3,1,2]).toSorted(function(a,b){return P("c",String(a-b))}).join()',
    ...['"x"', '"-1"', '"1.5"', '"2"', '"3"', '5'].flatMap((x) => ['a.length=' + x, 'Object.assign(a,{length:' + x + '})', '(function(){"use strict";a.length=' + x + '})()']
        .map((store) => '(function(){var a=Object.freeze([1,2,3]);' + store + ';return a.length})()')),
    '(function(){var u=Object.create(new Uint8Array(1));u[0]="7";u[9]=V(1,"8");u.NaN=E(2);return [typeof u[0],typeof u[9],Object.keys(u)].join()})()',
    '(function(){var u=Object.create(new Uint8Array(1));u[9]={valueOf:function(){L.push(1);Object.setPrototypeOf(u,{});return 7}};return Object.keys(u).join()+typeof u[9]})()',
    '(function(){var u={__proto__:{__proto__:new Uint8Array(1),set 9(v){L.push(typeof v)}}};u[9]="7";return Object.keys(u).join()})()',
    '(function(){function C(){return {__proto__:new Uint8Array(1),length:0}}var r=Array.of.call(C,"7","8",V(1,"9"));return [typeof r[0],typeof r[1],typeof r[2]].join()})()',
    ...['push.call(a,"7",V(1,"8"))', 'unshift.call(a,V(1,"8"),V(2,"9"))', 'reverse.call(a)', 'shift.call(a)', 'copyWithin.call(a,V(3,"3"),0,2)', 'fill.call(a,V(3,"8"),1)', 'sort.call(a,function(x,y){return x-y})', 'sort.call(a,5)', 'push.call(Object.freeze(a),"7")']
        .map((call) => '(function(){var a=Object.setPrototypeOf([V(5,"5"),4,,V(6,"1"),,2],new Uint8Array(1)),r;try{r=Array.prototype.' + call + '}catch(e){r=e.name}return [typeof r==="object"?r===a:r,a.length,Object.keys(a)].join("|")})()'),
    'Uint8Array.of(V(1,"1"),V(2,"2")).join()', 'String.fromCharCode(V(1,"65"),E(2),V(3,"66"))', 'Array.prototype.at.call({get length(){L.push("length");return V(1,"2")},1:5},V(2,"-1"))',
    'Array.prototype.findLast.call({length:"2",0:4,1:5},function(v,i,o){L.push(i,typeof o,arguments.length);return v===4})', 'Array.prototype.pop.call({get length(){return E(1)}})',
    'JSON.stringify(Array.from(Array.prototype.entries.call({get length(){L.push("length");return P(1,"2")},get 0(){L.push("item");return 7}})))',
    '[Array.prototype.at,Array.prototype.find,Array.prototype.pop,Array.prototype.keys,DataView].map(function(f){return f.name+f.length}).join()',
    'Array.prototype.at+""', 'Number.parseInt===parseInt', 'Array.prototype.values===Array.prototype[Symbol.iterator]'];

describe('arguments a native converts to a number, under the allocation meter', function () {
    this.timeout(120000);
    let vm;
    const run = async (body) => execute(vm, 'module.exports=function(){' + body + '};', { network: 'regtest', blockContext: BLOCK });
    const gas = async (text, setup, step) => {
        const { error, gasUsed } = await run('var s=' + text + ';+s;' + setup + step + ';');
        assert.strictEqual(error, null, step + ' ' + error);
        return gasUsed;
    };
    const LONG = '"0".repeat(' + (LENGTH - 1) + ')+"1"', SHORT = '("0").slice(1)+"1"';

    beforeEach(function () { vm = createVM(); vm.beginBlock(); });
    afterEach(function () { vm.endBlock(); });

    it('pays the length of the text once for each conversion', async function () {
        const wrong = [];
        for (const { setup, step, times } of STEPS) {
            const extra = (await gas(LONG, setup, step)) - (await gas(LONG, setup, '')) - (await gas(SHORT, setup, step)) + (await gas(SHORT, setup, ''));
            // Reading a text into a statement or a list can add its own few gas.
            if (extra < times * LENGTH - 2 || extra > times * LENGTH + 8) wrong.push(step + ' paid ' + extra);
        }
        assert.deepStrictEqual(wrong, []);
    });

    it('charges nothing more for a number, or for text of one character', async function () {
        const wrong = [];
        for (const { setup, step } of STEPS) {
            if (/^\+s|Number\(s\)|slice\(1\)/.test(setup + step)) continue;
            const [number, text] = [await gas('1', setup, step), await gas('"1"', setup, step)];
            if (number !== text) wrong.push(step + ' ' + number + ' ' + text);
        }
        assert.deepStrictEqual(wrong, []);
    });

    it('converts in the order of the native, and gives its results and errors', async function () {
        const plain = nodeVm.createContext({}), wrong = [];
        for (const expression of ORDERS) {
            const body = HOOKS + 'return run(function(){return ' + expression + '})';
            const expected = nodeVm.runInContext('(function(){' + body + '})()', plain), { error, returnValue } = await run(body);
            assert.strictEqual(error, null, expression + ' ' + error);
            if (returnValue !== expected && returnValue !== JSON.stringify(expected)) wrong.push([expression, returnValue, expected]);
        }
        assert.deepStrictEqual(wrong, []);
    });

    it('is not in the harness of a network without the allocation meter', function () {
        const bit = 1 << select.RULES.indexOf(allocationRule);
        for (const mask of [0, ((1 << select.RULES.length) - 1) & ~bit]) assert.ok(!/__am(Num|Defer|Worded|Element|Stored|OverTyped)\b/.test(select.harnessSourceFor(mask)));
        assert.ok(/__amNum\b/.test(select.deriveHarnessFor((1 << select.RULES.length) - 1)));
    });
});
