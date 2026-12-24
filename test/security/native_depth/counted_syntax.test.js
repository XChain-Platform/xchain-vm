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
// @ts-nocheck
'use strict';

const assert = require('assert');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'counted-syntax' };
const vm = createVM({ maxCpuTimeMs: 30000 });
async function valueOf(body) {
    const result = await execute(vm, 'module.exports=function(xchain){' + body + '}', { network: 'regtest', blockContext: BLOCK });
    assert.strictEqual(result.success, true, result.error);
    return JSON.parse(result.returnValue);
}

// What each program returns in plain JavaScript, checked against it below.
const SAME_AS_PLAIN = {
    'length of functions with code in their parameters': 'return [function(a,b=g(),c){},function({a}){},function(a=[],b){},(a,{b}={},c)=>1,function(a=1){}].map(function(f){return f.length}).join()',
    'parameter scope apart from body scope': 'var x="o";function f(a=x,g=()=>a){var x="i";a="q";return [a,g(),x].join()}return f()',
    'a body variable that shadows a parameter': 'function f(a,g=()=>a){var a;var r=a;a=2;return [r,a,g()].join()}return f(1)',
    'arguments beside defaults': 'function f(a,b=a+1){a=9;arguments[1]=7;return [arguments.length,arguments[0],b].join()}return f(1)+f(1,2,3)',
    'arguments beside a pattern': 'function f({a}){a=5;return arguments.length+":"+arguments[0].a}return f({a:1},2)',
    'this and super in defaults': 'class A{m(){return 4}}class B extends A{m(a=super.m(),b=this.n()){return a+b+super.m()}n(){return 1}}return new B().m()',
    'constructors with defaults': 'class A{constructor(v){this.v=v}}class B extends A{constructor(a,b=a*2){super(b);this.w=a}}var b=new B(3);return [b.v,b.w,b instanceof B,B.length].join()',
    'constructors that return an object': 'class A{constructor(a={}){return a}}var o={};return [new A(o)===o,new A() instanceof A].join()',
    'parameters read before they are set': 'function f(a=b,b=1){return a}try{f()}catch(e){return e.name+e.message}',
    'setters with a pattern': 'var s,o={set a({b=2}){s=b}},p={set a(v=3){s+=v}};o.a={b:7};p.a=undefined;return s',
    'evaluation order': 'var l=[];function f(a=l.push("a"),{b}={get b(){return l.push("b")}},[c]=[l.push("c")]){l.push("d");return l.join()}return f()',
    'frames released when a default throws': 'function f(a=g()){return a}function g(){throw 1}var n=0;for(var i=0;i<600;i++)try{f()}catch(e){n++}return n',
    'default constructors': 'class A{constructor(a,b){this.s=arguments.length+":"+a+b}}class B extends A{}class C extends B{}var c=new C(1,2,3);return [c.s,B.name,B.length,C.length,c instanceof B,c.constructor===C].join()',
    'default constructors over builtins': 'class N extends Array{}class M extends N{}class E extends TypeError{}var m=new M(1,2,3),e=new E("q");return [m.length,m instanceof M,e.message,e instanceof TypeError].join()',
    'default constructor errors': 'class A{}class B extends A{}class N extends null{}var r=[];try{B()}catch(e){r.push(e.message)}try{new N()}catch(e){r.push(e.message)}return r.join()',
    'a call through a run-time key': 'var o={n:4,m(a,b){return this.n+a+b}},k="m",t={toString(){return "m"}};return [o[k](1,2),o[t](3,4),[1,2][k==="m"?"join":0]("-")].join()',
    'instanceof with a hook of its own': 'class A{static [Symbol.hasInstance](v){return v===7&&this===A}}var k=Symbol.hasInstance;return [7 instanceof A,A[k](7),A[k](8)].join()',
    'instanceof through bound functions': 'class A{}var a=new A(),B=A.bind().bind(),k=Symbol.hasInstance,W=A[k];return [a instanceof B,({}) instanceof B,B[k](a),W.call(B,a),W.call(B,1),[a,1].map(W,B)].join()',
};

describe('native depth counted syntax', function () {
    this.timeout(60000);
    before(function () { vm.beginBlock(); });
    after(function () { vm.endBlock(); });

    for (const [name, body] of Object.entries(SAME_AS_PLAIN)) it('keeps ' + name, async function () {
        assert.strictEqual(await valueOf(body), new Function(body)());
    });

    it('gives one hasInstance whatever reads it, with the text and shape of the engine one', async function () {
        assert.strictEqual(await valueOf('class A{}var k=Symbol.hasInstance,p=(function(){}).__proto__,W=A[k];' +
            'return [W===Object.getOwnPropertyDescriptor(p,k).value,W===Object.getOwnPropertyDescriptors(p)[k].value,W===p[k],""+W,W.name,W.length].join("|")'),
        'true|true|true|function [Symbol.hasInstance]() { [native code] }|[Symbol.hasInstance]|1');
    });

    it('passes arguments on without an iterator a contract replaced', async function () {
        assert.strictEqual(await valueOf('var s;class A{constructor(a,b){s=a+b}}class B extends A{}var p=[].__proto__,k=Symbol.iterator,v=p[k];' +
            'p[k]=function(){throw 1};new B(1,2);p[k]=v;return s'), 3);
    });

    it('shows a contract the text it saw before the rewrites', async function () {
        const text = await valueOf('class A{}class B extends A{static m(q){return q instanceof A}get g(){return 1 instanceof A}}var k="h",o={h(z=[]){return z},i:function(){return o[k](1)}};' +
            'return [B,B.m,Object.getOwnPropertyDescriptor(B.prototype,"g").get,o.h,o.i,function(a=o.h()){return class extends A{}}].map(String).join("\\n")');
        assert.doesNotMatch(text, /__arrspread|__gasp|constructor|super/);
        for (const kept of ['q instanceof A', 'o[k](1)', 'class B extends __gas("x", A)', 'static m(q)', 'h(z = ', 'class extends __gas("x", A) {}']) assert.ok(text.includes(kept), kept);
    });
});
