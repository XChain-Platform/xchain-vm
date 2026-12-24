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
// Every way a contract makes the engine nest a frame, one row each. A row's source turns the
// zero-argument function G into one that reaches it through one more level of that form, so a
// chain of n rows nests n levels. Each form is counted: past the budget it ends in the depth
// fault. The forms the VM refuses are in REFUSED, with the text they end in; UNREAD are hooks
// the harness never reads, so nothing nests through them.
const FP = '(function(){}).__proto__';
const LINKS = 'for(var i=0;i<8;i++)b=b.bind()';
const FORMS = {
    // constructors
    defaultCtor: '(function(g){class A{constructor(){g()}}class B extends A{}class C extends B{}return function(){new C();return 1}})(G)',
    defaultCtorArgs: '(function(g){class A{constructor(){g()}}class B extends A{}class C extends B{}var a=[];a.length=130;a.fill(1);return function(){new C(...a);return 1}})(G)',
    explicitCtor: '(function(g){class A{constructor(){g()}}class B extends A{constructor(){super(1)}}return function(){new B();return 1}})(G)',
    ctorOfNative: '(function(g){class B extends Array{}return function(){g();return new B(1,2).length}})(G)',
    superGet: '(function(g){class A{get x(){return g()}}class B extends A{get x(){return super.x}}var b=new B();return function(){return b.x}})(G)',
    // parameter lists that run code
    paramDef: '(function(g){return function(a=g()){return a}})(G)',
    paramPat: '(function(g){return (function({a=g()}){return a}).bind(null,{})})(G)',
    paramGet: '(function(g){var o={get a(){return g()}};return (function({a}){return a}).bind(null,o)})(G)',
    paramIter: '(function(g){var o={[Symbol.iterator]:function(){return {next:function(){g();return {done:true}}}}},f=([a])=>1;return function(){return f(o)}})(G)',
    paramCtor: '(function(g){class A{constructor(a=g()){}}class B extends A{}return function(){new B();return 1}})(G)',
    paramKey: '(function(g){return function({[g()]:a}={}){return 1}})(G)',
    // instanceof and hasInstance
    hasInstance: '(function(g){var o={[Symbol.hasInstance]:function(){g();return true}};return function(){return 1 instanceof o}})(G)',
    hasInstanceBound: `(function(g){class P{static [Symbol.hasInstance](){g();return false}}class f extends P{}var b=f;${LINKS};return function(){return ({}) instanceof b}})(G)`,
    hasInstanceProtoGet: `(function(g){var f=()=>1,b=f;${LINKS};f.__proto__={__proto__:${FP},get prototype(){g();return {}}};return function(){return ({}) instanceof b}})(G)`,
    hasInstanceCall: `(function(g){var f=()=>1,b=f;${LINKS};f.__proto__={__proto__:${FP},get prototype(){g();return {}}};return W.call.bind(W,b,{})})(G)`,
    hasInstanceSome: `(function(g){var f=()=>1,b=f;${LINKS};f.__proto__={__proto__:${FP},get prototype(){g();return {}}};return [].some.bind([{}],W,b)})(G)`,
    hasInstanceMethod: `(function(g){var f=()=>1,b=f,k=Symbol.hasInstance;${LINKS};f.__proto__={__proto__:${FP},get prototype(){g();return {}}};return function(){return b[k]({})}})(G)`,
    hasInstanceChain: `(function(g){var h=CL.bind(g,null);class P{static get [Symbol.hasInstance](){return h}}class f extends P{}var b=f;${LINKS};return function(){return ({}) instanceof b}})(G)`,
    // getters, setters and conversions
    getter: '(function(g){var o={get a(){return g()}};return function(){return o.a}})(G)',
    getterNative: '(function(g){var o={};o.__defineGetter__("a",g);return function(){return o.a}})(G)',
    setter: '(function(g){var o={set a(v){g()}};return function(){o.a=1;return 1}})(G)',
    inherited: '(function(g){var o={get a(){return g()}};for(var i=0;i<30;i++)o={__proto__:o};return function(){return o.a}})(G)',
    toPrimAdd: '(function(g){var o={[Symbol.toPrimitive]:function(){g();return 1}};return function(){return ""+o}})(G)',
    toPrimNative: '(function(g){var o={};o[Symbol.toPrimitive]=g;return function(){try{return ""+o}catch(e){return 1}}})(G)',
    toStringTmpl: '(function(g){var o={toString:function(){g();return "a"}};return function(){return `${o}`}})(G)',
    valueOfNum: '(function(g){var o={valueOf:function(){g();return 1}};return function(){return o*2}})(G)',
    compare: '(function(g){var o={valueOf:function(){g();return 1}};return function(){return o<2}})(G)',
    computedKey: '(function(g){return function(){return ({[g()]:1}),1}})(G)',
    newTargetProto: '(function(g){var f=function(){}.bind();f.__defineGetter__("prototype",g);class A extends Object{}return function(){g();return 1}})(G)',
    // the iterator protocol, spread and destructuring
    forOf: '(function(g){var o={[Symbol.iterator]:function(){return {next:function(){g();return {done:true}}}}};return function(){for(var x of o);return 1}})(G)',
    iterReturn: '(function(g){var o={[Symbol.iterator]:function(){return {next:function(){return {done:false,value:1}},return:function(){g();return {}}}}};return function(){for(var x of o)break;return 1}})(G)',
    spreadArr: '(function(g){var o={[Symbol.iterator]:function(){return {next:function(){g();return {done:true}}}}};return function(){return [...o].length}})(G)',
    spreadCall: '(function(g){var o={[Symbol.iterator]:function(){return {next:function(){g();return {done:true}}}}};return function(){return (function(){return 1})(...o)}})(G)',
    spreadObj: '(function(g){var o={get a(){return g()}};return function(){return ({...o}).a}})(G)',
    destrArr: '(function(g){var o={[Symbol.iterator]:function(){return {next:function(){g();return {done:true}}}}};return function(){var [a]=o;return 1}})(G)',
    destrDef: '(function(g){return function(){var {a=g()}={};return a}})(G)',
    arrayFrom: 'Array.from.bind(Array,[1],G)',
    iterMap: '(function(g){return function(){return [1].values().map(function(){g();return 1}).toArray().length}})(G)',
    newSet: '(function(g){var o={[Symbol.iterator]:function(){return {next:function(){g();return {done:true}}}}};return function(){return new Set(o).size}})(G)',
    // template tags and callbacks
    tag: '(function(g){var t=function(){return g()};return function(){return t`a${1}b`}})(G)',
    sortCb: '(function(g){return function(){[2,1].sort(function(a,b){g();return a-b});return 1}})(G)',
    sortNative: '[].sort.bind([2,1],G)',
    replaceCb: '(function(g){return function(){return "a".replace("a",function(){g();return "b"})}})(G)',
    replaceNative: '"".replace.bind("a","a",G)',
    replaceHook: '(function(g){var o={[Symbol.replace]:function(){g();return "a"}};return function(){return "a".replace(o,"b")}})(G)',
    mapNative: '[].map.bind([1],G)',
    forEachMap: 'Map.prototype.forEach.bind(new Map([[1,1]]),G)',
    reviver: 'JSON.parse.bind(JSON,"1",G)',
    toJSON: 'JSON.stringify.bind(JSON,{toJSON:G})',
    replacer: 'JSON.stringify.bind(JSON,1,G)',
    // functions, bound chains and argument lists
    plain: '(function(g){return function(){return g()}})(G)',
    arrow: '(function(g){return ()=>g()})(G)',
    boundChain: '(function(g){for(var i=0;i<8;i++)g=g.bind(null);return g})(G)',
    boundArgs: '(function(g){return g.bind(null,1,2,3)})(G)',
    callBind: 'CL.bind(G,null)',
    applyBind: '(function(g){return g.apply.bind(g,null,[1,2])})(G)',
    applyMany: '(function(g){var a=[];a.length=600;a.fill(0);return function(){return g.apply(null,a)}})(G)',
    callMany: '(function(g){var a=[];a.length=700;a.fill(0);a[0]=null;return function(){return CL.apply(g,a)}})(G)',
    manyLiteral: '(function(g){var f=function(){return g()};return function(){return f(ARGS)}})(G)',
    manyParams: '(function(g){var f=function(PARAMS){return g()};return function(){return f(ARGS)}})(G)',
    spreadMany: '(function(g){var a=[];a.length=500;a.fill(0);return function(){return g(...a)}})(G)',
    // errors, text and copies
    errorText: '(function(g){var e={name:"n",message:{toString:function(){g();return "m"}}};return Error.prototype.toString.bind(e)})(G)',
    errorCtor: '(function(g){var m={toString:function(){g();return "m"}};return function(){new Error(m);return 1}})(G)',
    errorCause: '(function(g){var c={get cause(){return g()}};return function(){new TypeError("a",c);return 1}})(G)',
    thrown: '(function(g){return function(){try{throw new Error("a")}catch(e){return g()}finally{}}})(G)',
    joinText: '(function(g){var o={toString:function(){g();return "a"}};return [].join.bind([[o]])})(G)',
    concatSpread: '(function(g){var o={length:0};o.__defineGetter__(Symbol.isConcatSpreadable,g);return function(){return [].concat(o).length}})(G)',
    assignGet: '(function(g){var o={get a(){return g()}};return Object.assign.bind(Object,{},o)})(G)',
};

const REFUSED = {
    'field initialiser': ['class A{x=1}return new A().x', /unsupported syntax/],
    'static block': ['class A{static{A.y=1}}return A.y', /unsupported syntax/],
    'generator': ['function* g(){yield 1}return [...g()].length', /banned generator surface/],
    'yield delegation': ['function* g(){yield* [1]}return 1', /banned generator surface/],
    'async function': ['async function g(){await 1}return 1', /banned async surface/],
    'promise job': ['return Promise.resolve(1).then(function(){})', /banned async surface/],
    'new.target': ['function g(){return new.target}return 1', /unsupported syntax/],
    'computed super': ['class A{m(k){return super[k]}}return 1', /unsupported syntax/],
    'hasInstance through an optional chain': ['class A{}return A?.[Symbol.hasInstance]({})', /maximum call depth/],
    'hasInstance through a pattern': ['class A{}var {[Symbol.hasInstance]:w}=A;return 1', /maximum call depth/],
    'hasInstance as a template tag': ['class A{}return A[Symbol.hasInstance]`a`', /maximum call depth/],
};

const UNREAD = {
    'array species': 'var n=0,a=[1];a.constructor={get [Symbol.species](){n++}};a.map(function(x){return x});a.slice(0);a.filter(function(){return 1});a.splice(0,1);a.concat([1]);a.flat();return n',
    'typed array species': 'var n=0,a=new Uint8Array(4);a.constructor={get [Symbol.species](){n++}};a.map(function(x){return x});a.slice(0);return n',
    'stack capture hook': 'var n=0;Error.prepareStackTrace=function(){n++;return "x"};String(new Error("a").stack);return n',
    'proxy, reflect, eval and microtask globals': 'return ["Proxy","Reflect","eval","queueMicrotask","setTimeout"].filter(function(k){return globalThis[k]!==undefined}).length',
};

const listOf = (n, make) => Array.from({ length: n }, (_, i) => make(i)).join();
const HEAD = `var W=${FP}[Symbol.hasInstance],CL=${FP}.call,sum=0;function leaf(){sum++;return 0}`;

// The expression for one more level of a form around the variable g.
function level(name, args) {
    return FORMS[name].replace(/\bG\b/g, 'g').replace(/\bARGS\b/g, listOf(args, (i) => i)).replace(/\bPARAMS\b/g, listOf(args, (i) => 'p' + i));
}

// A program that nests `depth` levels, taking the named forms in turn, then calls the outermost.
function nesting(names, depth, args = 60) {
    const cases = names.map((name, i) => `case ${i}:g=${level(name, args)};break;`).join('');
    return `module.exports=function(xchain){${HEAD}var g=leaf,out;for(var n=0;n<${depth};n++){switch(n%${names.length}){${cases}}}` +
        'try{out=typeof g()}catch(e){out="threw "+(e&&e.name)}xchain.state.set("k",sum);return sum}';
}

module.exports = { FORMS, REFUSED, UNREAD, nesting };
