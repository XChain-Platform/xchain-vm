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
const { meterCode } = require('../../../src/metering.js');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');
const costs = require('../../../src/metering/allocation_costs.js');
const acorn = require('acorn');
const { findUnsupported, ALLOCATION_SYNTAX_REFUSAL, AllocationSyntaxError } = require('../../../src/metering/allocation_syntax.js');
const { CONTRACT_ECMA_VERSION } = require('../../../src/metering/reserved_identifiers.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'allocation-sinks' };
const SLOT = costs.ALLOCATION_SLOT_GAS;
const DATA = 'var arr=[];for(var j=0;j<400;j++)arr.push(j);';

// A body the allocation meter's closed syntax table refuses ends armed on its one stable
// error; unarmed it runs as before.
const REFUSED_ERROR = 'error: banned syntax: ' + ALLOCATION_SYNTAX_REFUSAL;
function refusedForm(body) {
    return findUnsupported(acorn.parse('module.exports=function(){' + body + '};',
        { ecmaVersion: CONTRACT_ECMA_VERSION, sourceType: 'script' })) !== null;
}

async function run(body, network) {
    const vm = createVM({ maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try { return await execute(vm, 'module.exports=function(){' + body + '};', { network, blockContext: BLOCK }); }
    finally { vm.endBlock(); }
}

async function both(body) {
    const [on, off] = await Promise.all([run(body, 'regtest'), run(body, 'mainnet')]);
    return { on, off, extra: on.gasUsed - off.gasUsed };
}

// The same body armed and unarmed, with the armed run charged at least `slots`
// more than the unarmed one and both returning the same value.
async function charged(body, slots) {
    const r = await both(body);
    if (refusedForm(body)) {
        assert.strictEqual(r.on.error, REFUSED_ERROR, body);
        assert.strictEqual(r.off.success, true, body + ' ' + r.off.error);
        return;
    }
    assert.strictEqual(r.on.success, true, body + ' ' + r.on.error);
    assert.strictEqual(r.on.returnValue, r.off.returnValue, body);
    assert.ok(r.extra >= slots * SLOT, body + ' charged ' + r.extra);
}

describe('allocation meter write sinks, native writers and iterator drains', function () {
    this.timeout(120000);

    it('routes every write whose key may be an index or length through the sink codes', function () {
        const source = 'var b=[],o={},k=3;b.length+=1;b[k]++;var [...c]=b;var q={[k]:1};b.x=1;b["y"]=2;';
        // Member targets in a pattern or a for head are refused under the gate, not sunk.
        for (const form of ['[b[0],b.length]=[1,2];', 'for(b[k] of [1]);', 'for(b.length in o);']) {
            const code = 'var b=[],o={},k=3;' + form;
            assert.throws(() => meterCode(code, { meterAllocations: true }), AllocationSyntaxError, form);
            assert.strictEqual(meterCode(code, { meterAllocations: false }), meterCode(code), form);
        }
        const off = meterCode(source, { meterAllocations: false });
        assert.strictEqual(off, meterCode(source));
        const on = meterCode(source, { meterAllocations: true });
        assert.ok(on.includes('__gas("t", b, k)[__gas("tk")]++'), on);
        assert.ok(on.includes('var [...c] = __gas("s", b)') && on.includes('[__gas("c", k)]: 1'), on);
        assert.ok(on.includes('b.x = 1') && on.includes('b["y"] = 2'), on);
    });

    it('keeps key coercion order, strict failures and write results identical when armed', async function () {
        for (const body of [
            "var log=[];var o={};var k={toString(){log.push('k');return 'x'}};o[k]=(log.push('v'),1);" +
                "o[k]-=(log.push('v'),1);o[k]++;[o[k]]=[(log.push('v'),1)];return log.join()+'|'+o.x;",
            "var b=[1,2,3];var r=(b.length=1);var s=(b['length']=5);b.length*=2;b.length++;return [r,s,b.length].join();",
            "var b=[];var c=0;var r=(b.length={valueOf(){c++;return 4}});return c+'|'+b.length+'|'+typeof r;",
            "var b=[];try{b.length={valueOf(){return 1.5}}}catch(e){return e.constructor.name+':'+e.message}return 'no';",
            "'use strict';var b=Object.freeze([1]);var out=[];try{b.length=0}catch(e){out.push(e.message)}" +
                "try{b['length']-=1}catch(e){out.push(e.message)}try{[b.length]=[0]}catch(e){out.push(e.message)}return out.join('|');",
            "var b=Object.freeze([1]);b.length=0;b['length']+=1;[b.length]=[0];b[{toString(){return '0'}}]=9;return b.join()+b.length;",
            "var n=null;try{n[{toString(){return 'x'}}]=1}catch(e){return e.message}",
            "var b=[];[b[0],b[1],...b[2]]=[1,2,3,4];for(b[5] of [7]);for(b['length'] in {3:1});return JSON.stringify(b);",
            "var log=[];var src={get length(){log.push('L');return 2},get 0(){log.push('0');return 'a'}};" +
                "var t=Object.assign([],src);return log.join()+'|'+t.length+'|'+JSON.stringify(Object.assign([1],{1:2},'xy'));",
            "var x;var it=[1,2].values();var y=([...x]=it);return String(y===it)+x.join();",
        ]) {
            const r = await both(body);
            if (refusedForm(body)) {
                assert.strictEqual(r.on.error, REFUSED_ERROR, body);
                assert.strictEqual(r.off.success, true, body + ' ' + r.off.error);
                continue;
            }
            assert.strictEqual(r.on.success, r.off.success, body);
            assert.strictEqual(r.on.returnValue, r.off.returnValue, body);
            assert.strictEqual(r.on.error, r.off.error, body);
        }
    });

    it('charges length and object-key writes from the value stored in every target position', async function () {
        const kl = 'var kl={toString:function(){return "length"}},lk={};lk[5000]=1;';
        for (const step of ['b["length"]=5000', 'b.length+=5000', 'b.length={valueOf:function(){return 5000}}',
            '[b.length]=[5000]', '({x:b.length}={x:5000})', 'for(b.length in lk);', 'b[kl]=5000', 'b[kl]+=5000'])
            await charged(kl + 'var b=[];' + step + ';return b.length;', 5000);
    });

    it('charges push, unshift and splice per item in every call form', async function () {
        for (const step of ['b.push.apply(b,arr)', 'Array.prototype.push.call(b,...arr)', 'var f=[].push;f.apply(b,arr)',
            'b.push.bind(b)(...arr)', 'b.unshift.apply(b,arr)', 'b.splice.apply(b,[0,0].concat(arr))'])
            await charged(DATA + 'var b=[];' + step + ';return b.length;', 400);
    });
});

describe('allocation meter write sinks, native writers and iterator drains', function () {
    this.timeout(120000);

    it('charges assign growth, computed literal keys and array-like writers', async function () {
        await charged('var b=[];Object.assign(b,{length:4000});return b.length;', 4000);
        await charged('var b=[];Object.assign(b,{1000:1});return b.length;', 1000);
        await charged('var k=1000;var q={[k]:1};return Object.keys(q).length;', 1000);
        await charged('var o=Array.prototype.fill.call({length:2000},0);return o[1999];', 2000);
        await charged('var q={0:1,length:1000};Array.prototype.reverse.call(q);return q[999];', 1000);
        const gap = 'var g={};g[1000]=1;';
        for (const step of ['var c={...g}', 'var {x,...c}=g', 'var c=Object.fromEntries([[1000,1]])',
            'var c=Object.groupBy([1],function(){return 1000})'])
            await charged(gap + step + ';return Object.keys(c).length;', 1000);
    });

    it('meters builtin iterator drains per step', async function () {
        for (const expr of ['[...arr.values()]', 'Array.from(arr.entries())', 'arr.entries().toArray()',
            '(function(){var [...c]=arr.keys();return c})()', '(function(){return [...arguments]}).apply(null,arr)',
            'arr.filter(Boolean)'])
            await charged(DATA + 'var r=' + expr + ';return r.length;', 400);
    });

    it('keeps the Array, push and unshift surfaces identical when armed', async function () {
        const body = "var d=Object.getOwnPropertyDescriptor(Array,'prototype');var p=Array.prototype;" +
            "return [Object.getOwnPropertyNames(Array).join(),d.writable,d.configurable,Array.from.length,Array.of.length," +
            "Array.length,Array.name,p.push.length,p.push.name,p.unshift.length,p.splice.length,p.fill.length," +
            "Object.getOwnPropertyDescriptor(p,'push').writable,Object.getOwnPropertyDescriptor(p,'push').configurable].join('|');";
        const r = await both(body);
        assert.strictEqual(r.on.returnValue, r.off.returnValue);
        assert.ok(r.on.returnValue.startsWith('"length,name,prototype,isArray,from,of'), r.on.returnValue);
    });

    // A wrapper of this meter is a strict method, so it has the native's own two names. The
    // legacy meters' plain-function wrappers, which it covers, also showed a prototype. One
    // it leaves in place keeps the prototype and, being strict, loses arguments and caller.
    const PLAIN = /length\/name(?:\/arguments\/caller)?\/prototype (\w+) (\w+) object$/;
    it('keeps every Array, Object, JSON, collection and iterator function surface identical when armed', async function () {
        const r = await both(SURFACE);
        assert.strictEqual(r.on.success, true, r.on.error);
        const [on, off] = [JSON.parse(JSON.parse(r.on.returnValue)), JSON.parse(JSON.parse(r.off.returnValue))];
        assert.ok(Object.keys(on).length > 100);
        // The collection constructor gate, armed on regtest at genesis, wraps Map and Set.
        const own = (k) => !/^(Map|Set)( names|\.prototype\.constructor)$/.test(k);
        for (const k of Object.keys(on).filter(own)) {
            if (on[k] === off[k] || on[k] === off[k].replace('/arguments/caller', '')) continue;
            assert.strictEqual(on[k], off[k].replace(PLAIN, 'length/name $1 $2 undefined'), k);
        }
        assert.strictEqual(on.calls, 'TypeError,TypeError,TypeError');
    });
});

// name, length, own names, attributes and constructibility of every function on the
// builtins the allocation meter wraps, plus push on a null, bare and new receiver.
const SURFACE = "var hs=[['Array',Array],['Object',Object],['JSON',JSON],['Map',Map],['Set',Set]," +
    "['Array.prototype',Array.prototype],['String.prototype',String.prototype],['Map.prototype',Map.prototype]," +
    "['Set.prototype',Set.prototype],['ArrayIterator',Object.getPrototypeOf([].values())]," +
    "['Iterator',Object.getPrototypeOf(Object.getPrototypeOf([].values()))]],out={};" +
    "for(var h=0;h<hs.length;h++){var o=hs[h][1],ns=Object.getOwnPropertyNames(o);out[hs[h][0]+' names']=ns.join();" +
    "for(var i=0;i<ns.length;i++){var d=Object.getOwnPropertyDescriptor(o,ns[i]);if(!d||typeof d.value!=='function')continue;" +
    "var f=d.value;out[hs[h][0]+'.'+ns[i]]=[f.name,f.length,Object.getOwnPropertyNames(f).join('/'),d.writable," +
    "d.configurable,typeof f.prototype].join(' ');}}var t=[];" +
    "try{Array.prototype.push.call(null,1);t.push('none')}catch(e){t.push(e.constructor.name)}" +
    "try{var p=[].push;p(1);t.push('none')}catch(e){t.push(e.constructor.name)}" +
    "try{new ([].push)();t.push('none')}catch(e){t.push(e.constructor.name)}out.calls=t.join();return JSON.stringify(out);";
