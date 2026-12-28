/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * This file is part of XChain Platform. Licensed under the GNU Affero
 * General Public License v3.0 or later; see LICENSE.md. A commercial
 * license (without AGPL source-disclosure terms) is available -
 * contact legal@dankest.llc.
 **********************************************************************
 * Every price for work that makes nothing: the gas a step adds for a longer input is the
 * work the engine can do on it, however the step is written.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const C = require('../../../src/metering/allocation_costs.js');
const { sourceGas } = require('../../../src/metering/source_price.js');
const { call, timed } = require('./helpers/slow_programs.js');

const TIMES = 200;
const same = 'var s="ab".repeat(N),t="ab".repeat(N);s[0];t[0];';
const sorted = 'var a=[];for(var i=0;i<4;i++)a[i]="a".repeat(N)+i;';
const table = (type, add) => `var m=new ${type}();for(var i=0;i<N;i++)m.${add};`;

// name: [setup, step, work of one step for size N]. A price that takes other charges with it
// is held to at least its work.
const EXACT = {
    '===': [same, 's===t', (n) => 2 * n],
    '!==': [same, 's!==t', (n) => 2 * n],
    '==': [same, 's==t', (n) => 2 * n],
    '<': [same, 's<t', (n) => 2 * n],
    '>=': [same, 's>=t', (n) => 2 * n],
    'a case of a switch': [same, 'switch(s){case t:}', (n) => 2 * n],
    'Object.is': [same, 'Object.is(s,t)', (n) => 2 * n],
    'Map get': [table('Map', 'set(i,i)'), 'm.get(1)', (n) => C.BUCKET_WORK * n],
    'Map has': [table('Map', 'set(i,i)'), 'm.has(1)', (n) => C.BUCKET_WORK * n],
    'Map set': [table('Map', 'set(i,i)'), 'm.set(1,1)', (n) => C.BUCKET_WORK * n],
    'Set has': [table('Set', 'add(i)'), 'm.has(1)', (n) => C.BUCKET_WORK * n],
    'Set add': [table('Set', 'add(i)'), 'm.add(1)', (n) => C.BUCKET_WORK * n],
    'Set delete': [table('Set', 'add(i)'), 'm.delete(-1)', (n) => C.BUCKET_WORK * n],
    'Map.groupBy a long key: a lookup and a store': [same, 'Map.groupBy([1],()=>s)', (n) => 2 * 2 * n],
    'Map.groupBy a long key it holds: one lookup more': [same, 'Map.groupBy([1,2],()=>s)', (n) => 3 * 2 * n],
};
const LEAST = {
    'indexOf': [same, 's.indexOf("bbbbbbbbbb")', (n) => (10 + C.SEARCH_STOP_WORK) * 2 * n],
    'includes': [same, 's.includes("bbbbbbbbbb")', (n) => (10 + C.SEARCH_STOP_WORK) * 2 * n],
    'lastIndexOf': [same, 's.lastIndexOf("bbbbbbbbbb")', (n) => (10 + C.SEARCH_STOP_WORK) * 2 * n],
    'startsWith': [same, 's.startsWith(t)', (n) => 2 * n],
    'endsWith': [same, 's.endsWith(t)', (n) => 2 * n],
    'split': [same, 's.split("bbbbbbbbbb")', (n) => (10 + C.SEARCH_STOP_WORK) * 2 * n],
    'replace': [same, 's.replace("bbbbbbbbbb","")', (n) => (10 + C.SEARCH_STOP_WORK) * 2 * n],
    'a text looked for in a list': [same + 'var a=[t,t,t,t];', 'a.indexOf(s+"")', (n) => 4 * 2 * n],
    'a sort with no comparison': [sorted, 'a.sort()', (n) => 3 * n],
    'toSorted': [sorted, 'a.toSorted()', (n) => 3 * n],
    'Set forEach with a native callback': [table('Set', 'add(i)'), 'm.forEach(isNaN)', (n) => C.WORK_PER_GAS * n],
};

// What a program pays to run, without the price of its text.
const gas = async (body) => {
    const r = await timed(call(body), 20000000);
    assert.strictEqual(r.error, null, body.slice(0, 80) + ': ' + r.error);
    return r.gasUsed - sourceGas(call(body));
};
// Gas TIMES steps add for size n.
async function added(setup, step, n) {
    const body = setup.replace(/N/g, n) + 'for(i=0;i<' + TIMES + ';i++){';
    return await gas('var i;' + body + step + '}') - await gas('var i;' + body + '}');
}

describe('work pricing, by the size of the input', function () {
    this.timeout(60000);
    const small = 100, large = 2100;

    for (const [name, [setup, step, work]] of Object.entries(EXACT)) it('charges ' + name + ' exactly its work', async function () {
        const paid = await added(setup, step, large) - await added(setup, step, small);
        const due = TIMES * (work(large) - work(small)) / C.WORK_PER_GAS;
        assert.ok(due >= 100 && Math.abs(paid - due) <= 2, 'paid ' + paid + ' for ' + due);
    });

    for (const [name, [setup, step, work]] of Object.entries(LEAST)) it('charges ' + name + ' at least its work', async function () {
        const paid = await added(setup, step, large) - await added(setup, step, small);
        const due = TIMES * (work(large) - work(small)) / C.WORK_PER_GAS;
        assert.ok(due >= 100 && paid >= due - 2, 'paid ' + paid + ' for ' + due);
    });
});

describe('work pricing of Map.groupBy', function () {
    this.timeout(60000);

    it('charges each item for the groups there are, as a Map filled by hand does', async function () {
        const list = (n) => 'var a=[];for(var i=0;i<' + n + ';i++)a[i]=i;';
        const grouped = async (n, by) => await gas(list(n) + 'Map.groupBy(a,' + by + ')') - await gas(list(n));
        // Every item its own group: the entries it walks past are 0, 1, 2 and so on, twice each.
        const past = (n) => 2 * C.BUCKET_WORK * n * (n - 1) / 2 / C.WORK_PER_GAS;
        const [short, long] = [await grouped(1000, '(x)=>x'), await grouped(4000, '(x)=>x')];
        const due = past(4000) - 4 * past(1000);
        assert.ok(Math.abs(long - 4 * short - due) < 0.02 * due, 'paid ' + (long - 4 * short) + ' for ' + due);
        // One group: the same few steps for each item, however many came before it.
        const more = async (n) => await grouped(2 * n, '()=>1') - await grouped(n, '()=>1');
        assert.ok(Math.abs(await more(4000) - 4 * await more(1000)) <= 5);
    });
});

describe('work pricing, by the step', function () {
    this.timeout(60000);

    it('charges a remainder whose quotient is past the safe integers', async function () {
        const steps = (x) => added('var x=' + x + ';', 'x%3', 0);
        assert.strictEqual(await steps('1e300') - await steps('10'), TIMES * C.REMAINDER_WORK / C.WORK_PER_GAS);
    });

    it('charges the host math that works to its last digit', async function () {
        const priced = async (name) => (await timed('module.exports=function(xchain){return xchain.math.' + name + '}')).gasUsed;
        // Results of one character, so the price of the text is the same.
        const calls = { sqrt: 'sqrt("4")', pow: 'pow("2","2")', log: 'log("1")', log2: 'log2("2")', log10: 'log10("10")' };
        const add = await priced('add("2","2")');
        for (const [name, price] of Object.entries(C.MATH_WORK_GAS))
            assert.ok(Math.abs(await priced(calls[name]) - add - price) < 25, name);
    });

    it('charges a block for the code under it, and a short one what it did', async function () {
        const line = (n) => added('var a=1,b=2,c;', 'c=a+b;'.repeat(n), 0);
        const [none, few, many] = [await line(0), await line(4), await line(4000)];
        assert.strictEqual(few - none, 0);
        const perStep = (many - none) / TIMES;
        assert.ok(perStep * C.BLOCK_WORK_PER_GAS >= 4000 * C.HELPER_WORK, String(perStep));
    });

    it('charges a catch and an engine error for the size of the function around them', async function () {
        const skipped = (n) => 'if(!i)return;' + 'g();'.repeat(n);
        const landing = (n) => gas('var i=1,j=0;function g(){}function f(){for(;j<200;j++){try{throw 1}catch(e){}}' + skipped(n) + '}i=0;f()');
        const named = (n) => gas('var i=1,j=0,u;function g(){}function f(){for(;j<200;j++){try{u.x}catch(e){}}' + skipped(n) + '}i=0;f()');
        const [short, long] = [await landing(1), await landing(2000)];
        assert.ok(long - short >= TIMES * 2000 * C.SCAN_CALL_WORK / C.BLOCK_WORK_PER_GAS, 'catch ' + (long - short));
        assert.ok(await named(2000) - await named(1) > long - short + TIMES * 2000 * 4 / C.ERROR_CHARS_PER_GAS, 'engine error');
    });
});

describe('prototype chain limits', function () {
    this.timeout(60000);
    const TOO_LONG = 'error: prototype chain is too long', TOO_MANY = 'error: too many prototype changes';
    const ways = {
        'Object.create': 'o=Object.create(o)',
        'a literal': 'o={__proto__:o}',
        'a class': 'C=class extends C{}',
        'a constructor whose prototype is set': 'F=function(){};F.prototype=o;o=new F()',
        'a constructor whose prototype is defined': 'F=function(){};F["proto"+"type"]=o;o=new F()',
    };
    const build = (step, n) => call('var o={},C=class{},F;for(var i=0;i<' + n + ';i++){' + step + '}return 1');

    for (const [name, step] of Object.entries(ways)) it('allows ' + name + ' up to the limit and no further', async function () {
        assert.strictEqual((await timed(build(step, C.CHAIN_MAX - 4))).error, null);
        assert.strictEqual((await timed(build(step, C.CHAIN_MAX + 4))).error, TOO_LONG);
    });

    for (const [name, move] of Object.entries({ 'Object.setPrototypeOf': 'Object.setPrototypeOf(a,b)', 'the __proto__ setter': 'a.__proto__=b' }))
        it('counts the links ' + name + ' adds for the whole run', async function () {
            const moves = (n) => call('for(var i=0;i<' + n + ';i++){var a={},b={};' + move + '}return 1');
            assert.strictEqual((await timed(moves(20))).error, null);
            assert.strictEqual((await timed(moves(100))).error, TOO_MANY);
        });

    it('a contract can catch the refusal and carry on', async function () {
        const r = await timed(call('var o={};try{for(;;)o=Object.create(o)}catch(e){return e.name+": "+e.message}'));
        assert.strictEqual(r.returnValue, '"TypeError: prototype chain is too long"');
    });
});
