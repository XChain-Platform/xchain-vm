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
 * Under the allocation meter a contract reaches no function it did not write or pay for
 *
 * A sloppy function can read which function called it, through .caller. If the metering
 * rewrite wrapped an operand in a function of its own, a contract function called from
 * there could keep that wrapper, and with it every variable in scope, without paying for
 * either. So the rewrite adds no function: not for an operator, and not to hold the source
 * of a destructuring assignment that ends in an object rest. The one exception is the arrow
 * the native depth rule moves a parameter list that runs code into. It is paid for as a
 * closure, and its guard counts one run of it, so it refuses to run a second time.
 * These tests read .caller in every way a contract can, from every place an operand runs,
 * and hold on to all that they find.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const acorn = require('acorn');
const walk = require('acorn-walk');
const { meterCode } = require('../../../src/metering.js');
const { measure, LIMIT } = require('../../determinism/allocation_meter/helpers/growth_hooks.js');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const { PARAMETER_ARROW } = require('./helpers/parameter_arrow.js');

const run = (code) => measure({ name: 'hidden', code });
const contract = (body) => 'module.exports=function main(){' + body + '};';

// Ways for g to read the function that called it. k holds "caller".
const SPELLINGS = {
    dot: 'g.caller', string: 'g["caller"]', key: 'g[k]', 'object key': 'g[{toString(){return k}}]',
    pattern: '(function(){var {caller:c}=g;return c})()', 'computed pattern': '(function(){var {[k]:c}=g;return c})()',
    'parameter pattern': '(function({caller:c}){return c})(g)', rest: '(function(){var {name,...r}=g;return r.caller})()',
    optional: 'g?.caller', 'optional key': 'g?.[k]', 'or write': '(g.caller||=1)', 'and write': '(g.caller&&=g.caller)',
    'nullish write': '(g.caller??=1)', 'or key write': '(g[k]||=1)',
    descriptor: 'Object.getOwnPropertyDescriptor(g,"caller").value', descriptors: 'Object.getOwnPropertyDescriptors(g).caller.value',
    'getter lookup': '(function(){var f=g.__lookupGetter__("caller");return f&&f.call(g)})()',
    inherited: 'Object.create(g).caller', 'inherited key': 'Object.create(g)[k]', prototype: 'Object.getPrototypeOf(g).caller',
    callee: 'arguments.callee.caller', 'callee key': 'arguments.callee[k]', super: '({__proto__:g,m(){return super.caller}}).m()',
    'super key': '({__proto__:g,m(){return super[k]}}).m()', chain: '(function f1(){return f1.caller&&f1.caller.caller})()',
    spread: '({...g}).caller', assign: 'Object.assign({},g).caller', entries: 'Object.fromEntries(Object.entries(g)).caller',
    'own names': 'Object.getOwnPropertyNames(g).map(n=>g[n]).filter(f=>typeof f=="function")[0]',
    stack: '(function(){Error.prepareStackTrace=(e,s)=>s;var s=new Error().stack;return s&&s[1]&&s[1].getFunction&&s[1].getFunction()})()',
};
const REFUSED = ['or write', 'and write', 'nullish write', 'or key write', 'super key'];
// Every place an operand, or the accessor behind a name or a member, calls g.
const PLACES = ['x-=g()', 'x+=g()', 'x=7*g()', 'x=g()-7', 'x=g()+7', 'x=x<g()', 'x=-g()', 'x=`${g()}`', 'q.a-=g()', 'q.a+=g()', 'q[g()]-=1', 'q[g()]+=1', 'q[g()]++',
    'gx++', '++gx', 'x=gx--', 'gx-=1', 'gx+=1', 'q.g++', '--q.g', 'q.g-=1', 'q.g+=1', 'x-={valueOf:g}', 'x={valueOf:g}*2', 'x+={toString:g}', 'x={valueOf:g};x++',
    'for(gx=0;x<1;gx++)x=9', 'var {b=g()}=q', 'x=[...[g()]]', 'x=new Array(g())', 'delete q[g()]', 'f()'];

const EVERY_OPERATOR = 'var a=1,b=2,o={a:1,k:"k"},f=function(){return a-b},h=()=>a*b;class C{m(){this.v-=1;return this.v++}}' +
    ['-', '*', '/', '%', '**', '&', '|', '^', '<<', '>>', '>>>', '+'].map((op) => `a=a${op}b;a${op}=b;o.a${op}=b;o[o.k]${op}=b;`).join('') +
    'a++;++a;a--;--a;b=a++;b=--a;o.a++;b=o.a--;++o[o.k];b=-a;b=+a;b=~a;b=a<b;b=a==b;for(var i=0;i<3;i++){}for(;a>9;a-=1){}b=`${a}${o.a}`;return [a,b,f(),h(),new C().m()]';
const GATES = ['meterToNumber', 'specEvalOrder', 'meterCallSpread', 'meterRestPattern', 'nativeStackTerminal', 'nativeDepth'];
const ALL_GATES = Object.fromEntries(GATES.concat('meterAllocations').map((gate) => [gate, true]));

function functionsIn(code) {
    let count = 0;
    walk.full(acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script' }), (node) => { if (/Function/.test(node.type)) count++; });
    return count;
}

describe('functions a contract can reach under the allocation meter', function () {
    this.timeout(120000);

    it('adds no function to a contract, whichever other gates are on', function () {
        const code = contract(EVERY_OPERATOR);
        for (let mix = 0; mix < 1 << GATES.length; mix++) {
            const options = { meterAllocations: true };
            GATES.forEach((gate, i) => { options[gate] = (mix >> i & 1) === 1; });
            if (options.nativeDepth && !options.nativeStackTerminal) continue; // the rule carries that one
            const out = meterCode(code, options);
            assert.strictEqual(functionsIn(typeof out === 'string' ? out : out.code), functionsIn(code), JSON.stringify(options));
        }
    });

    for (const [name, read] of Object.entries(SPELLINGS)) {
        it('finds only its own functions, and the arrow f pays for, by ' + name, async function () {
            const r = await run(contract('var k="cal"+"ler",x=5,q={a:1},seen=[];' +
                'function g(){var c;try{c=' + read + '}catch(e){c="error"}seen[seen.length]=c;return 1}' +
                'function f(a=g(),{b=g()}={},[c=g()]=[]){}globalThis.__defineGetter__("gx",g);globalThis.__defineSetter__("gx",g);q.__defineGetter__("g",g);q.__defineSetter__("g",g);' +
                PLACES.map((place) => '{' + place + '}').join(';') +
                ';return seen.map(c=>typeof c!=="function"?"none":c===main?"main":c===g?"g":c===f?"f":"hidden "+c)'));
            if (REFUSED.includes(name)) {
                assert.match(String(r.error), /banned syntax: unsupported syntax/);
                return;
            }
            assert.strictEqual(r.error, null);
            const seen = JSON.parse(r.result);
            assert.ok(seen.length >= PLACES.length, 'g ran ' + seen.length + ' times');
            const hidden = seen.filter((c) => c.startsWith('hidden'));
            for (const c of hidden) assert.ok(c.startsWith('hidden ' + PARAMETER_ARROW) && c.includes('}, a = (__gas(1), g())'), c);
        });
    }

    // The source of such an assignment waits in the harness until its rest copies it.
    const LATE = {
        'a declaration': 'var {a=g(),...r}=q;return [c===main,a,r]', 'an assignment': 'var a,r;({a=g(),...r}=q);return [c===main,a,r]',
        'an assignment used as a value': 'var a,r,v=({a=g(),...r}=q);return [c===main&&v===q,a,r]',
        'an assignment inside the default of another': 'var a,r,p,s,o={d:4};({a=({p=g(),...s}=o,s.d-3),...r}=q);return [c===main&&s.d===4,a,r]',
        'an assignment after one whose default threw': 'var a,r,p,s;function t(){throw 1}for(var i=0;i<3;i++)try{({p=t(),...s}={z:9})}catch(e){}({a=g(),...r}=q);return [c===main&&s===undefined,a,r]',
        'an assignment around one whose default threw': 'var a,r,p,s;function t(){throw 1}({a=(function(){try{({p=t(),...s}={z:9})}catch(e){}return g()})(),...r}=q);return [c!==main,a,r]',
    };
    for (const [name, body] of Object.entries(LATE)) {
        it('adds no function to ' + name + ' with a late object rest', async function () {
            const code = contract('var q={b:1},c;function g(){c=g.caller;return 1}' + body);
            const out = meterCode(code, ALL_GATES);
            assert.strictEqual(functionsIn(typeof out === 'string' ? out : out.code), functionsIn(code));
            const r = await run(code);
            assert.deepStrictEqual([r.error, r.result], [null, '[true,1,{"b":1}]']);
        });
    }

    it('leaves a key named caller on an ordinary object alone', async function () {
        const r = await run(contract('var o={caller:"addr"},f={caller:()=>7};var {caller:c}=o;o.caller+="!";return [o.caller,o["cal"+"ler"],f.caller(),(0,f.caller)(),c]'));
        assert.deepStrictEqual([r.error, r.result], [null, '["addr!","addr!",7,7,"addr"]']);
    });
});

describe('a contract that keeps the caller of every operand', function () {
    this.timeout(300000);

    // Each round makes a scope of n numbers that the operand after it can see, and keeps the caller.
    const names = (n) => Array.from({ length: n }, (_, j) => 'a' + j.toString(36));
    const HOLDS = {
        'a subtraction': (all) => 'x=7*' + all, 'a compound assignment': (all) => 'x-=' + all, 'a member assignment': (all) => 'q.a-=' + all,
        'a member concat': (all) => 'q.a+=' + all, 'a parameter default': (all) => 'function h(a=' + all + '){}h()', 'a late default': (all) => 'var {b=' + all + ',...r}=q',
        'a late default in an assignment': (all) => 'var b,r;({b=' + all + ',...r}={})',
        'a global accessor': (all) => 'gx++;x=()=>' + all,
    };
    const keeper = (n, use) => contract('var x=5,q={a:1},K=globalThis.K=[];function g(){K[K.length]=g.caller;return 1}' +
        'globalThis.__defineGetter__("gx",g);globalThis.__defineSetter__("gx",g);' +
        'for(var i=0;i<1000000;i++){let ' + names(n).map((a) => a + '=i').join(',') + ';' + use('(' + names(n).join(',') + ',g())') + '}return K.length');

    // At 5,500 names the source is just under the 64 KB limit on a contract.
    for (const n of [1000, 4000, 5500]) {
        for (const [name, use] of Object.entries(HOLDS)) {
            it('ends within its gas, not its memory, with ' + n + ' names in reach of ' + name, async function () {
                const code = keeper(n, use);
                if (n === 5500) assert.ok(code.length > 63000 && code.length < 65536, 'length ' + code.length);
                const r = await run(code);
                assert.match(String(r.error), /^out_of_(gas|stack)/);
                assert.ok(r.bytes !== null && r.bytes <= LIMIT, 'held ' + r.bytes);
            });
        }
    }
});

describe('operands passed by value', function () {
    this.timeout(120000);

    const SAME = [
        'var l=[],x=10;function f(n){l.push(n);return n}x-=f(1);x=f(8)-f(3)*f(2);x%=f(4);return [x,l]',
        'var x=5;x-=(x=1,2);return x', 'var x=5;x+=(x=1,2);return x', 'var x=5;var y=x-(x=1);return [x,y]',
        'var x=5;return [x++,x,++x,x--,x,--x,x]', 'var x="7";var y=x++;return [x,y,typeof y]', 'var x="a";x++;return String(x)',
        'var x={valueOf(){return 4}};var y=x++;return [x,y]', 'var x;x++;return String(x)', 'var x=null;return [x++,x]',
        'var i=0,a=[1,2,3];a[i++]-=i;a[i++]+=i;a[i]=i++;return [a,i]', 'var o={a:1};o.a-=(o.a=9,1);return o', 'var o={a:1};o.a+=(o={a:5},1);return o',
        'var l=[];var o={get a(){l.push("get");return 3},set a(v){l.push("set"+v)}};var y=o.a++;o.a-=1;o.a+=1;--o.a;return [y,l]',
        'var l=[];var o={a:1};(l.push("o"),o)[(l.push("k"),"a")]-=(l.push("r"),1);return [o,l]',
        'var l=[];var o={a:1};(l.push("o"),o)[{toString(){l.push("key");return "a"}}]+=(l.push("r"),1);return [o,l]',
        'var l=[];var o={a:1};var y=(l.push("o"),o)[{toString(){l.push("key");return "a"}}]--;return [o,l,y]',
        'var p={b:5},o={a:1};o[{toString(){p.b-=1;p.b+=2;return "a"}}]-=1;return [o,p]', 'var p={b:5},o={a:1};o[{toString(){p.b-=1;p.b+=2;return "a"}}]+=1;return [o,p]',
        'var o={a:1};o[{toString(){o.a-=1;return "a"}}]+=1;return o', 'var o={a:1};o[{toString(){o.a+=1;return "a"}}]++;return o',
        'var p={b:5},o={get a(){p.b-=1;return 3},set a(v){p.c=v}};o.a-=1;o.a+=1;return p', 'var p={b:5},o={a:1};o.a-={valueOf(){p.b+=1;p.b-=3;return 2}};o.a+=(p.b-=1,p.b+=4);return [o,p]',
        'const c=1;try{c++}catch(e){return [e.name,c]}', 'const c=1;try{c-=1}catch(e){return [e.name,c]}', 'try{t-=1;let t=1}catch(e){return e.name}', 'try{t++;let t=1}catch(e){return e.name}',
        'var l=[];try{null[(l.push("k"),"a")]-=(l.push("r"),1)}catch(e){l.push(e.name)}return l', 'var l=[],n=null;try{n.a+=(l.push("r"),1)}catch(e){l.push(e.name)}return l', 'var n;try{n.a++}catch(e){return e.name}',
        'var x=1;try{x-=(function(){throw new Error("r")})()}catch(e){return [x,e.message]}', 'var o={a:1};try{o.a-=(function(){throw new Error("r")})()}catch(e){return [o,e.message]}',
        'var x=1;try{x-=Symbol()}catch(e){return [x,e.name]}', 'var x=Symbol();try{x++}catch(e){return e.name}',
        'var n=0,x={valueOf(){n++;if(n<3){var y=x++;return y}return 5}};var z=x++;return [n,z,x]',
        'var x=3,o={valueOf(){x=100;return 1}};var y=x-o;x-=o;return [x,y]', 'var x=2;x-=x++;return x', 'var x=2;x=x++ - x--;return x', 'var x=2;var y=(x++)+(x++)*(++x);return [x,y]',
        'let s=0;for(let i=0,j=9;i<j;i++,j--)s+=i*j;return s', 'let f=[];for(let i=0;i<3;i++)f.push(()=>i);return f.map(g=>g())',
        'class A{constructor(){this.n=1}bump(){return this.n++ - --this.n}}var a=new A();return [a.bump(),a.n]', 'return (function(a,b){a-=b;b++;return [a,b,arguments[0]]})(5,1)',
    ];
    for (const body of SAME) {
        it('gives what plain JavaScript gives: ' + body.slice(0, 80), async function () {
            const r = await run(contract(body));
            assert.deepStrictEqual([r.error, r.result], [null, JSON.stringify(new Function(body)())]);
        });
    }
});
