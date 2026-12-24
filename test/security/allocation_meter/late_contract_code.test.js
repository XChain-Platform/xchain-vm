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
 * Contract code that runs between a measurement and the copy it was made for
 *
 * A default, a getter, a computed key, a conversion or a set-like method that fills the
 * source again pays for what is then copied, and the values a contract sees stay those
 * of plain JavaScript.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { ALLOCATION_SLOT_GAS } = require('../../../src/metering/allocation_costs.js');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const { measure, LIMIT } = require('../../determinism/allocation_meter/helpers/growth_hooks.js');

const run = (body, timestamp) => measure({ name: body, code: 'module.exports=function(){' + body + '};', timestamp });
const KEEP = 'var K=globalThis.keepAlive=[];', FILL = 'x[1020]=x[2530]=1';

const LEAKS = {
    'an object rest whose default fills the source': KEEP + 'var x={},a,r;for(;;)K[K.length]=[' + Array(40).fill('(({a=(' + FILL + '),...r}=x),delete x[1020],delete x[2530],r)').join() + ']',
    'object rests that share one fill': KEEP + 'var x;function g(n){var {a=(n>0?g(n-1):(' + FILL + ')),...r}=x;K[K.length]=r;return 1}for(;;){x={};g(60)}',
    'object rests of a view one call resizes': KEEP + 'var b=new ArrayBuffer(1,{maxByteLength:20000}),x=new Uint8Array(b);function g(n){var {a=(n>0?g(n-1):b.resize(20000)),...r}=x;K[K.length]=r;return 1}for(;;){b.resize(0);g(40)}',
    'an object rest written through a global setter': 'var K=[],a,x={};globalThis.keepAlive=K;globalThis.__defineSetter__("zr",function(v){K[K.length]=v});for(;;){({a=(' + FILL + '),...zr}=x);delete x[1020];delete x[2530]}',
    'array spreads of a Map a later item fills': KEEP + 'function f(m){for(var i=0;i<1500;i++)m.set(i,i)}for(;;){var m=new Map();K[K.length]=[' + Array(60).fill('...m').join() + ',f(m)]}',
    'a set method whose has fills the receiver': KEEP + 'function u(S,n){var f=1;return S.intersection({size:1,has:function(k){if(f){f=0;if(n>0)K[K.length]=u(S,n-1);else for(var i=0;i<2000;i++)S.add(i)}return true},keys:function(){return [].values()}})}for(;;)K[K.length]=u(new Set([1]),20)',
};

// Bodies that must return what plain JavaScript returns.
const SAME = [
    'var log=[],x={get a(){log.push("a");x.z=9;return undefined},b:2};var {a=(log.push("d"),x.y=7),...r}=x;return [a,r,log]',
    'var x={a:1,b:2,c:3},k="b";var {a,[k]:q,...r}=x,s=r.c;return [a,q,r,s]',
    'var a,r,x={a:1,b:2};var v=({a=5,...r}=x);return [v===x,a,r]',
    'var x={a:1};function f(){var a,r;({a=arguments.length,q=this,...r}=arguments[0]);return [a,r]}return f(x,2)',
    'var o={p:0,q:{b:3}};var {p,...r}=o;r.q.b=4;return [p,r,o]',
    'var {length,...r}="abc";return [length,r]',
    'var u=new Uint8Array([4,5,6]);var {1:m,...r}=u;return [m,r]',
    'try{var {a,...r}=null}catch(e){return e instanceof TypeError}',
    'try{var a,r;({a,...r}=undefined)}catch(e){return e instanceof TypeError}',
    'for(var {a,...r}={a:1,b:2},n=0;n<1;n++);return [a,r]',
    'const {a,...r}={a:1,b:2};let {b,...s}=r;return [a,b,r,s]',
    'var s=Symbol("k"),x={a:1,[s]:2};var {a,...r}=x;return [r[s],Object.keys(r)]',
    'var __gasr0=5;var {a,...r}={a:1,b:2};return [__gasr0,a,r]',
    'var [a,b=2,...r]=new Set([1,undefined,3,4]);return [a,b,r]',
    'var b=new ArrayBuffer(6,{maxByteLength:9}),u=new Uint8Array(b);return u.join({toString(){b.resize(2);return "-"}})',
    'var b=new ArrayBuffer(3,{maxByteLength:9}),u=new Uint8Array(b);return u.join({toString(){b.resize(9);return "-"}})',
    'return [new Uint8Array([1,2,3]).join(),new Uint8Array(0).join("x"),new Int16Array([-1,2]).join(undefined)]',
    'try{return [1,2,3].with(-9,1)}catch(e){return e.message}',
    'try{return [1,2,3].with(7.5,1)}catch(e){return e.message}',
    'var S=new Set([1,2]);return [...S.union({size:1,has:Boolean,keys(){S.add(3);return [9].values()}})]',
    'var a=[1,2,3,4];return [a.fill(0,{valueOf(){a.length=2;return 1}}),a.length]',
    'var a=[1,2,3,4];return [a.copyWithin(0,{valueOf(){a.length=3;return 2}}),a.length]',
    'var o={};o.__defineGetter__({toString(){return "k"}},function(){return 8});return [o.k,Object.keys(o)]',
    'return JSON.parse({toString(){return "[1,{\\"a\\":2}]"}})',
];

describe('contract code between a measurement and its copy', function () {
    this.timeout(120000);

    for (const [name, body] of Object.entries(LEAKS)) {
        it('charges ' + name, async function () {
            const r = await run(body);
            assert.match(String(r.error), /^out_of_gas/);
            assert.ok(r.bytes <= LIMIT, 'held ' + r.bytes);
        });
    }

    it('charges a typed array join for the size its separator leaves', async function () {
        const r = await run('var b=new ArrayBuffer(1,{maxByteLength:250000}),u=new Uint8Array(b),s="\\u0800".repeat(2100);return u.join({toString(){b.resize(250000);return s}}).length');
        assert.deepStrictEqual([r.error, r.result], [null, '1']);
        assert.ok(r.bytes <= LIMIT, 'held ' + r.bytes);
    });

    // The second block is from before the nesting guard, which used to convert the text.
    for (const timestamp of [1900000000, 1000]) {
        it('charges JSON.parse for a text an object converts to, at block time ' + timestamp, async function () {
            const r = await run(KEEP + 'var t="["+"[],".repeat(20000)+"[]]",o={toString:function(){return t}};for(;;)K[K.length]=JSON.parse(o)', timestamp);
            assert.match(String(r.error), /^out_of_gas/);
            assert.ok(r.bytes <= 2 * LIMIT, 'held ' + r.bytes);
        });
    }

    for (const body of SAME) {
        it('returns what plain JavaScript returns: ' + body.slice(0, 90), async function () {
            const r = await run(body);
            assert.deepStrictEqual([r.error, r.result], [null, JSON.stringify(new Function(body)())]);
        });
    }

    it('charges the rest of an assignment for what its default put in the source', async function () {
        const rest = (keys) => 'var x={},a,r;for(var i=0;i<' + keys + ';i++)x["k"+i]=i;({a=(x[1000]=1),...r}=x);return r[1000]';
        const [few, many] = [await run(rest(1)), await run(rest(301))];
        const [fewWrites, manyWrites] = [await run(rest(1).replace(',...r', '')), await run(rest(301).replace(',...r', ''))];
        assert.deepStrictEqual([few.result, many.result], ['1', '1']);
        // The two blocks differ by a few gas for the code itself.
        assert.ok(few.gas - fewWrites.gas >= 990 * ALLOCATION_SLOT_GAS, 'the element gap was not paid for: ' + (few.gas - fewWrites.gas));
        const keys = (many.gas - few.gas) - (manyWrites.gas - fewWrites.gas);
        assert.ok(keys >= 300 * ALLOCATION_SLOT_GAS, 'the keys were not paid for: ' + keys);
    });
});
