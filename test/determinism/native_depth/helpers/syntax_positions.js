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
 *
 **********************************************************************
 * A call in every place the contract syntax takes an expression
 *
 * POSITIONS holds one function per place. Its own code calls it again inside a call F(...)
 * whose argument list can be made as wide as a test likes, so the frame that is live while
 * the engine goes deeper is the one that place is compiled into, the bodies the metering
 * writes for an operand included. position(name, width, depth) is the whole contract.
 ********************************************************************/
// @ts-nocheck
'use strict';

const ARITHMETIC = ['-', '*', '/', '%', '&', '|', '^', '<<', '>>', '>>>'];

// CALL is the wide call. Each of these is the value of a return statement.
const EXPRESSIONS = {
    plain: 'CALL', sequence: '(1,CALL)', condition: 'CALL?1:2', branch: 'n?CALL:2', or: '0||CALL', nullish: 'null??CALL',
    not: '!CALL', negate: '-CALL', 'bitwise not': '~CALL', 'unary plus': '+CALL', typeof: 'typeof CALL', void: 'void CALL',
    'text left': 'CALL+"a"', 'text right': '"a"+CALL', template: '`a${CALL}`', tag: 'F`a${CALL}`', 'key read optional': 'o[CALL]?.a',
    list: '[CALL]', 'list second': '[1,CALL]', 'spread list': '[...[CALL]]', 'spread call': 'F(...[CALL])', 'spread call later': 'F(1,...[2],CALL)',
    'spread new': 'new A(...[CALL])', 'spread object': '({...{a:CALL}})', 'beside a spread': '({...o,a:CALL})',
    'object value': '({a:CALL})', 'object key': '({[CALL]:1})', 'method key': '({[CALL](){}})', 'getter key': '({get [CALL](){return 1}})',
    'class key': 'class{[CALL](){}}', 'static key': 'class{static [CALL](){}}', extends: 'class extends (CALL,A){}',
    new: 'new A(CALL)', method: 'new A().m(CALL)', 'call optional': 'F?.(CALL)', 'key optional': 'o?.[CALL]',
    'in left': 'CALL in o', 'in right': '1 in (CALL,o)', 'instanceof left': 'CALL instanceof A', 'instanceof right': 'o instanceof (CALL,A)',
    delete: 'delete o[CALL]', assign: '(o.k=CALL)', 'assign key': '(o[CALL]=1)', 'assign by key': '(o["a"+n]=CALL)',
    'add assign': '(o.k+=CALL)', 'add assign key': '(o[CALL]+=1)', 'subtract assign key': '(o[CALL]-=1)', 'count key': 'o[CALL]++',
    'call by key': '(o[CALL]||F)(1)', log: 'xchain.log(CALL)', stringify: 'JSON.stringify(CALL)', map: '[1].map(function(){return CALL})',
    'called arrow': '(()=>CALL)()', strict: 'CALL===1', equal: 'CALL==1', 'equal right': '1==CALL', less: 'CALL<1', 'less right': '1<CALL',
};
for (const operator of ARITHMETIC) {
    EXPRESSIONS['left of ' + operator] = 'CALL' + operator + '2';
    EXPRESSIONS['right of ' + operator] = '2' + operator + 'CALL';
}

const STATEMENTS = {
    'pattern default': 'var {a=CALL}={}', 'pattern key': 'var {[CALL]:a}={}', 'list default': 'var [a=CALL]=[]',
    'assigned default': 'var a;({a=CALL}={})', 'assigned list default': 'var a;[a=CALL]=[]',
    'default beside a rest': 'var {a=CALL,...c}={}', 'assigned default beside a rest': 'var a,c;({a=CALL,...c}={})',
    'for in': 'for(var x in CALL);', 'for of': 'for(var x of [CALL]);', 'for of default': 'for(var {a=CALL} of [{}]);',
    'for of list default': 'for(var [a=CALL] of [[]]);', 'for start': 'for(var i=CALL;i<1;i++);', 'for test': 'for(;CALL!==1;);',
    'for step': 'for(var i=0;i<1;i+=CALL);', while: 'while(CALL!==1);', 'do while': 'do{}while(CALL!==1)', if: 'if(CALL);',
    switch: 'switch(CALL){case 1:return 1}', case: 'switch(1){case CALL:return 1}', throw: 'try{throw CALL}catch(e){}',
    catch: 'try{throw 1}catch(e){return CALL}', 'caught default': 'try{throw {}}catch({a=CALL}){}',
    'caught list default': 'try{throw []}catch([a=CALL]){}', 'caught key': 'try{throw {}}catch({[CALL]:a}){}',
    finally: 'try{}finally{CALL}', label: 'a:{CALL;break a}', let: '{let a=CALL;let g=()=>a;return g()}',
    super: 'class Z extends A{constructor(){super(CALL)}}new Z()', 'super method': 'class Z extends A{m(){return super.m(CALL)}}return new Z().m()',
    sort: '[2,1].sort(function(){return CALL})', getter: 'return ({get a(){return CALL}}).a', setter: '({set a(v){CALL}}).a=1',
};
for (const operator of ['+', ...ARITHMETIC].map((sign) => sign + '=')) {
    STATEMENTS['name ' + operator] = 'var a=1;a' + operator + 'CALL';
    STATEMENTS['member ' + operator] = 'o.k' + operator + 'CALL';
    STATEMENTS['key ' + operator] = 'o["k"+""]' + operator + 'CALL';
}

const PARAMETERS = {
    'parameter default': 'n,a=n?CALL:LEAF', 'parameter pattern': 'n,{a=n?CALL:LEAF}={}', 'parameter key': 'n,{[n?CALL:LEAF]:a}={}',
    'parameter list': 'n,[a=n?CALL:LEAF]=[]', 'second parameter default': 'n,a=1,b=n?CALL:LEAF',
};

// Whole definitions of f.
const DEFINITIONS = {
    'arrow default': 'var f=(n,a=n?CALL:LEAF)=>1;',
    'method default': 'var m={f(n,a=n?CALL:LEAF){return 1}},f=m.f;',
    'constructor default': 'class C{constructor(n,a=n?CALL:LEAF){}}var f=function(n){return new C(n)};',
    'setter default': 'var f=function(n){({set a({x=n?CALL:LEAF}){}}).a={}};',
    'arrow operand': 'var f=n=>n?1*CALL:LEAF;',
    'nested operands': 'function f(n){return n?1*(2-(3|(4*CALL))):LEAF}',
    'chained assignment': 'function f(n){var a=1;return n?(a-=a*=a|=CALL):LEAF}',
};

const POSITIONS = { ...DEFINITIONS };
for (const [name, value] of Object.entries(EXPRESSIONS)) POSITIONS[name] = `function f(n){if(!n)return LEAF;return ${value}?1:1}`;
for (const [name, body] of Object.entries(STATEMENTS)) POSITIONS[name] = `function f(n){if(!n)return LEAF;${body};return 1}`;
for (const [name, list] of Object.entries(PARAMETERS)) POSITIONS[name] = `function f(${list}){return 1}`;

const SETUP = 'var hit=0,o={k:1},F=function(){return 1};class A{constructor(a){}m(a){return 1}}';

/** The contract that nests one position, with width more arguments beside each nested call. */
function position(name, width, depth, { setup = '', leaf = '1', end = 'xchain.state.set("k",hit);return hit' } = {}) {
    const call = 'F(' + '0,'.repeat(width) + 'f((hit++,n-1)))';
    const define = POSITIONS[name].split('CALL').join(call).split('LEAF').join(leaf);
    return `module.exports=function(xchain){${SETUP}${setup}${define}f(${depth});${end}}`;
}

module.exports = { POSITIONS, position };
