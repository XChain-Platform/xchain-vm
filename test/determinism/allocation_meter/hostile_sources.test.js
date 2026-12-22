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
 * XChain VM: allocation meter over sources a contract supplies
 *
 * A native that drains a contract's iterator or array-like, or lists the keys
 * of a contract's object, does the whole of that work in one call. Each row
 * hands one native a source that never ends, claims a huge length or carries
 * keys that exist only once they are listed, and must end at the gas ceiling
 * with its isolate alive, under half the heap and well inside the clock.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { verdict } = require('./helpers/run_sweep.js');
const { measure } = require('./helpers/sweep_probe.js');

// Each of these well under the wall clock, so a row the clock would end fails.
const MOST_MS = 10000;

// An iterator whose next is a native that costs nothing and never finishes.
const SELF = 'var free=Iterator.prototype[Symbol.iterator];function self(){var o=Object.create(Iterator.prototype);' +
    'o.next=free;o.value=o;o[0]="k";o[1]=1;return o}function own(x){x[Symbol.iterator]=self;return x}' +
    'var made={get [Symbol.iterator](){return self}},TA=Object.getPrototypeOf(Uint8Array);';
const HELPERS = 'function hand(n){return globalThis["_"+"_"+n]}';
const row = (name, setup, step) => ({ name, setup, step: 'try{a.push(' + step + ')}catch(e){}' });
const each = (label, setup, steps) => steps.map((step) => row(label + ' ' + step, setup, step));

const ITERATORS = each('endless iterator', SELF, [
    'Array.from(self())', 'Array.from(self(),free)', 'Array.from.call(function(){},self())', 'new Uint8Array(self())',
    'new Int32Array(self())', 'Uint8Array.from(self())', 'TA.from.call(Uint8Array,self(),free)', 'self().toArray()',
    'new AggregateError(self())', 'AggregateError(self(),"m")', 'Object.groupBy(self(),free)', 'Map.groupBy(self(),free)',
    'Object.fromEntries(self())', 'new Map(self())', 'new Set(self())', '[...self()]', 'Math.max(...self())',
    'Array.from(own([1]))', 'Array.from(own(new Map()))', 'Array.from(own(new String("ab")))', 'new Uint8Array(own([1]))',
    'new AggregateError(own(new Set()))', 'Object.fromEntries(own([]))', 'Object.groupBy(own([1]),free)',
    'Object.fromEntries(made)', 'new AggregateError(made)', 'Object.groupBy(made,free)', 'Uint8Array.from(made)',
]).concat(
    each('patched builtin iteration', SELF + 'Array.prototype[Symbol.iterator]=self;', ['Array.from([1])', 'new Uint8Array([1])', 'Object.fromEntries([1])']),
    each('patched builtin next', SELF + 'Object.getPrototypeOf([].values()).next=function(){return {done:false,value:[1,1]}};' +
        'Object.getPrototypeOf([].values()).next=free;Array.prototype[Symbol.iterator]=self;', ['Array.from([1])', 'new AggregateError([1])']),
    each('iterator on a primitive', SELF + 'Number.prototype[Symbol.iterator]=self;', ['Array.from(5)', 'Object.fromEntries(5)']));

const LENGTHS = each('claimed length', HELPERS, [
    'hand("tmpl")({length:50000000})', 'hand("tmpl")(Object.create({length:50000000}))', 'hand("tmpltag")(Math.abs,{length:50000000},[],[])',
    'hand("tmpltag")(Math.abs,[],[],{length:50000000})', 'hand("tmpltagm")({m:Math.abs},"m",[],[],{length:50000000})',
    'Array.prototype.find.call({length:4000000000},Math.abs)', 'Array.prototype.findLastIndex.call(Object.create({length:4000000000}),Math.abs)',
]).concat(
    each('free step', SELF + HELPERS + 'var view=new Uint8Array(400000);function C(){return view}Number.prototype[0]="s";Number.prototype[1]=[];', [
        'view.find(free)', 'view.forEach(free)', 'view.reduce(free,0)', 'TA.from.call(C,{length:400000},free)',
        'TA.from.call(C,{get length(){return 400000}},free)', 'hand("arrspread")(view)', 'hand("objspread")(view)']),
    each('inherited length', '', ['Array.prototype.fill.call(Object.create({length:16000}),1)', 'Array.prototype.slice.call(Object.create({length:16000}))',
        'Array.prototype.map.call(Object.create({length:16000}),Number)']),
    each('gap below a length only contract code knows', '', ['Array.prototype.push.call({get length(){return 1000},set length(v){}},1)',
        'Array.prototype.push.call({length:{valueOf(){return 1000}}},1)', 'Object.fromEntries(new Map([["1000",0]]))']));

const KEYS = ['var big=new String("a".repeat(400000));', 'var big=new Uint8Array(400000);'].flatMap((setup, i) => each(i ? 'view keys' : 'string keys', setup + HELPERS, [
    'Object.keys(big)', 'Object.values(big)', 'Object.entries(big)', 'Object.getOwnPropertyNames(big)', 'Object.getOwnPropertySymbols(big)',
    'Object.getOwnPropertyDescriptors(big)', 'Object.assign({},big)', 'Object.assign(big,{})', 'Object.freeze(big)', 'Object.seal(big)', '({...big})', '({...big,m(){}})',
    'JSON.stringify(big)', '(function(){for(var k in big)return k})()', '(function(){for(var k in Object.create(big))return k})()',
    'Array.prototype.join.call({__proto__:big,length:0})', 'Array.prototype.flat.call({__proto__:big,length:0})',
    'hand("objspreadmeter")(big)', 'hand("objspread")([["s",big]])']));

// Listing 400,000 keys builds 17 MiB or more, so a list paid first leaves almost none.
// These charge one gas a key, which the ceiling still covers for one listing.
const LISTS_ONCE = /JSON\.stringify|objspreadmeter|Object\.assign\(big|__proto__:big/;
const PAID_FIRST_MIB = 4;

async function assertPaid(rows, most) {
    const bad = [];
    for (const row of rows) {
        const result = await measure(row, 'regtest');
        if (verdict(row, result) !== 'pass' || !result.alive || result.ms > MOST_MS ||
            (most && result.used > most && !LISTS_ONCE.test(row.name))) bad.push(result);
    }
    assert.deepStrictEqual(bad, []);
}

describe('allocation meter over contract-supplied sources', function () {
    this.timeout(600000);

    it('charges each item of an iterator before the native drains it', () => assertPaid(ITERATORS));
    it('charges a claimed length, a free step and an index gap before the work', () => assertPaid(LENGTHS));
    it('charges a key list before it is built', () => assertPaid(KEYS, PAID_FIRST_MIB));
});
