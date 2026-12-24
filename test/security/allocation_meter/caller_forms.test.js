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
 * The forms are made from the closed syntax table, not from a list: each operator the
 * table accepts is written with a caller read, by several spellings of the key, in each
 * place it takes, and each node type must have a form here. Function.prototype carries
 * conversion hooks, so an operator that converts a caller hands it over too. Then every
 * function of the price table is given a contract function wherever it might call one.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const acorn = require('acorn');
const walk = require('acorn-walk');
const { ALLOCATION_SYNTAX_ROWS } = require('../../../src/metering/allocation_syntax.js');
const { RULES, harnessSourceFor } = require('../../../src/index/armed_harness/select.js');
const { PRICE_TABLE } = require('../../../src/index/armed_harness/allocation_surface/price_table.js');
const { EXERCISES, setupFor } = require('../../determinism/allocation_meter/helpers/sweep_exercises.js');
const { functionExpression } = require('../../determinism/allocation_meter/helpers/sweep_rows.js');
const { measure } = require('../../determinism/allocation_meter/helpers/growth_hooks.js');
const { PARAMETER_ARROW } = require('./helpers/parameter_arrow.js');

// Every text of one to four operator characters, and the operators that are words.
const TEXTS = ['in', 'instanceof', 'typeof', 'void', 'delete'];
for (let size = 1, last = ['']; size <= 4; size++) {
    last = last.flatMap((text) => [...'=+-*/%<>|^&?!~'].map((c) => text + c));
    TEXTS.push(...last);
}
const accepted = (type) => TEXTS.filter(ALLOCATION_SYNTAX_ROWS[type].scalars.operator);

// Spellings of a caller. g is the function under way and k holds "caller".
const MEMBERS = ['g.caller', 'g["caller"]', 'g[k]', 'g[{toString(){return k}}]', 'arguments.callee.caller', 'Object.create(g).caller'];
const CALLER = 'g.caller';

const each = (list, make) => list.flatMap(make);
// Forms per node type. A form keeps what it finds with see(); hooks keep the rest.
const FORMS = {
    AssignmentExpression: each(accepted('AssignmentExpression'), (op) => each(MEMBERS, (m) => [m + op + '1', 'see(' + m + op + 'hook)', 'see(' + m + op + CALLER + ')'])),
    UpdateExpression: each(accepted('UpdateExpression'), (op) => each(MEMBERS, (m) => ['see(' + op + m + ')', 'see(' + m + op + ')', m + op])),
    UnaryExpression: each(accepted('UnaryExpression'), (op) => MEMBERS.map((m) => 'see(' + op + ' ' + m + ')')),
    BinaryExpression: each(accepted('BinaryExpression'), (op) => each(MEMBERS, (m) => ['see((' + m + ')' + op + ' f)', 'see(({a:1})' + op + ' ' + m + ')', 'see((' + m + ')' + op + ' hook)'])),
    LogicalExpression: each(accepted('LogicalExpression'), (op) => MEMBERS.map((m) => 'see((' + m + ')' + op + '(' + m + '))')),
    MemberExpression: MEMBERS.map((m) => 'see(' + m + ')').concat('see(g.caller.caller)', 'see(g.caller.arguments)', 'see((g.caller||{}).prototype)'),
    ChainExpression: ['see(g?.caller)', 'see(g?.[k])', 'see(g.caller?.caller)', 'g.caller?.()'],
    Property: ['see({a:g.caller}.a)', 'see(Object.keys({[g.caller]:1}))', 'see({get a(){return g.caller}}.a)', 'see(((g)=>{var {caller}=g;return caller})(g))'],
    ObjectPattern: ['var {caller:c}=g;see(c)', 'var {[k]:c}=g;see(c)', 'var c;({caller:c}=g);see(c)', 'see((({caller:c})=>c)(g))', 'for(var {caller:c} of [g])see(c)', 'var {a:{caller:c}}={a:g};see(c)'],
    ArrayPattern: ['var [{caller:c}]=[g];see(c)', 'var [c]=[g.caller];see(c)', 'var c;([c]=[g.caller]);see(c)'],
    AssignmentPattern: ['var {a=g.caller}={};see(a)', 'var {caller:c=1}=g;see(c)', '((a=g.caller)=>see(a))()', 'var {a=g.caller,...r}={b:1};see(a)', 'var a,r;({a=see(g.caller),...r}={b:1})'],
    RestElement: ['var {name,...r}=g;see(r.caller)', 'var {length,...r}=g.caller;see(r.caller)', 'var [...a]=[g.caller];see(a[0])'],
    ObjectExpression: ['see({a:1,b:g.caller}.b)'], ArrayExpression: ['see([1,g.caller][1])'], SpreadElement: ['see({...g}.caller)', 'see([...[g.caller]][0])', 'see(...[g.caller])', 'see({...g.caller}.caller)'],
    SequenceExpression: ['see((1,g.caller))'], ConditionalExpression: ['see(g.caller?g.caller:0)'],
    CallExpression: ['see(g.caller)', 'if(g.caller&&g.caller!==main)g.caller(1)', 'see(fp.call.call(function(){return this},g.caller))'],
    NewExpression: ['see(new (function(){this.c=g.caller})().c)', 'see(new Array(g.caller)[0])'],
    TemplateLiteral: ['see(`${g.caller}`)', 'see(`a${g.caller}b${g[k]}`)'], TemplateElement: ['see(`a${g.caller}`)'], TaggedTemplateExpression: ['((s,c)=>see(c))`${g.caller}`', '(function(s){see(arguments.callee.caller)})`x`'],
    Literal: ['see(g["caller"])'], Identifier: ['var c=g.caller;see(c)', 'c1=g.caller;see(c1)'], ThisExpression: ['see((function(){return this.caller}).call(g))'], Super: ['see({__proto__:g,m(){return super.caller}}.m())'],
    FunctionExpression: ['(function(){see(arguments.callee.caller)})()', 'see((function f1(){return f1.caller&&f1.caller.caller})())'], ArrowFunctionExpression: ['(()=>see(g.caller))()'],
    ClassExpression: ['see(new (class{constructor(){this.c=g.caller}})().c)', 'see((class extends (function(){}){static m(){return super.caller}}).m())'], ClassBody: ['see((class{static m(){return g.caller}}).m())'],
    MethodDefinition: ['see((class{static get a(){return g.caller}}).a)', 'see(Object.keys(new (class{[g.caller](){}})()))'], ClassDeclaration: ['class A{m(){return g.caller}}see(new A().m())'],
    FunctionDeclaration: ['function h(){return h.caller&&h.caller.caller}see(h())'], VariableDeclaration: ['let c=g.caller;see(c)', 'const c=g.caller;see(c)'], VariableDeclarator: ['var a=1,c=g.caller;see(c)'],
    ExpressionStatement: ['g.caller;see(g.caller)'], BlockStatement: ['{let c=g.caller;see(c)}'], EmptyStatement: [';see(g.caller)'], ReturnStatement: ['see((()=>{return g.caller})())'],
    LabeledStatement: ['a:see(g.caller)'], BreakStatement: ['a:for(;;){see(g.caller);break a}'], ContinueStatement: ['a:for(var i=0;i<1;i++){see(g.caller);continue a}'],
    IfStatement: ['if(g.caller)see(g.caller);else see(g[k])'], SwitchStatement: ['switch(g.caller){case main:see(g.caller);break;default:see(g[k])}'], SwitchCase: ['switch(1){case see(g.caller):}'],
    ThrowStatement: ['try{throw g.caller}catch(e){see(e)}'], TryStatement: ['try{see(g.caller)}finally{see(g[k])}'], CatchClause: ['try{throw g}catch({caller:c}){see(c)}'],
    WhileStatement: ['while(see(g.caller)&&0);'], DoWhileStatement: ['do{see(g.caller)}while(0)'], ForStatement: ['for(var c=g.caller;c;c=0)see(c)'],
    ForInStatement: ['for(var n in {[g.caller]:1})see(n)', 'for(var n in g)see(g[n])'], ForOfStatement: ['for(var c of [g.caller])see(c)'],
};
// The program is the contract itself, which no function encloses.
const NO_FORM = ['Program'];

// Every place an operand, a conversion or an accessor calls g.
const PLACES = ['x-=g()', 'x+=g()', 'x=7*g()', 'x=g()+7', 'x=`${g()}`', 'q.a-=g()', 'q[g()]+=1', 'q[g()]++', 'gx++', 'gx-=1', 'q.g++', 'q.g+=1', 'x-={valueOf:g}', 'x={toString:g}+"a"',
    'var {b=g()}=q', 'var {b=g(),...r}=q', 'var b,r;({b=g(),...r}=q)', 'x=[...[g()]]', 'f()', 'q.m(g())', 'delete q[g()]'];
const SETUP = 'var x=5,q={a:1,m:function(){}},k="cal"+"ler",now=0,taken=[],c1;var fp=Object.getPrototypeOf(function(){}),text=fp.call.bind(fp.toString);' +
    'function see(v){taken[taken.length]=v;return v}' +
    'var hook={valueOf:function(){see(arguments.callee.caller);return 1},toString:function(){see(arguments.callee.caller);return "h"}};' +
    // What a conversion of a caller hands over: the caller itself, as this.
    '["valueOf","toJSON",Symbol.toPrimitive].forEach(function(n){fp.__defineGetter__(n,function(){return function(){see(this);return "t"}})});';
// Lists each function found once, by its text, beside where it was found first.

const REPORT = 'var out=[],met=new Set(),count=[];function report(where){var n=0;for(var i=0;i<taken.length;i++){var c=taken[i];if(typeof c!=="function")continue;n++;if(met.has(c))continue;met.add(c);out[out.length]=[where,text(c)]}count[count.length]=n;taken=[]}';

// A directive put in every function of a source, so a function without it is no contract's.
const MARK = 'written by the contract';
function marked(code) {
    const edits = [];
    walk.full(acorn.parse(code, { ecmaVersion: 2020 }), ({ type, body }) => {
        if (!/Function/.test(type)) return;
        if (body.type === 'BlockStatement') edits.push([body.start + 1, '"' + MARK + '";']);
        else edits.push([body.start, '{"' + MARK + '";return ('], [body.end, ')}']);
    });
    // Later places first. Where two meet, the inner one was seen first and goes in first.
    edits.sort((a, b) => b[0] - a[0]);
    return edits.reduce((text, [at, add]) => text.slice(0, at) + add + text.slice(at), code);
}

// What a contract found that its own source does not hold, but for the arrow that runs a
// parameter list once.
async function strangers(body) {
    const code = marked('module.exports=function main(){' + SETUP + REPORT + body + 'return JSON.stringify([out,count])};');
    const r = await measure({ name: 'caller', code });
    if (r.error !== null) return { error: r.error };
    const [found, count] = JSON.parse(JSON.parse(r.result));
    return { found: found.filter(([, text]) => !text.includes(MARK) && !text.startsWith(PARAMETER_ARROW)), count };
}

const inPlaces = (forms) => 'var forms=[' + forms.map((form) => 'function(g){' + form + '}').join() + '];' +
    'function g(){try{forms[now](g)}catch(e){}return 1}function f(a=g(),{b=g()}={}){}' +
    'globalThis.__defineGetter__("gx",g);globalThis.__defineSetter__("gx",g);q.__defineGetter__("g",g);q.__defineSetter__("g",g);' +
    'var places=[' + PLACES.map((place) => 'function(){' + place + '}').join() + '];' +
    'for(now=0;now<forms.length;now++){for(var j=0;j<places.length;j++){x=5;try{places[j]()}catch(e){}}report(now)}';

// Tries the items together, and in halves where a contract runs out or is refused. Returns those refused alone.
async function inParts(items, make, each) {
    const r = await strangers(make(items));
    if (!r.error) { each(items, r); return []; }
    assert.match(r.error, /^out_of_(gas|stack)|banned operator/, r.error + ' in ' + JSON.stringify(items).slice(0, 300));
    if (items.length === 1) return /banned/.test(r.error) ? items : [];
    const half = Math.ceil(items.length / 2);
    return (await inParts(items.slice(0, half), make, each)).concat(await inParts(items.slice(half), make, each));
}

describe('forms that touch the caller of a function', function () {
    this.timeout(300000);

    it('are told from the harness by a mark its text does not hold', function () {
        assert.ok(!harnessSourceFor((1 << RULES.length) - 1).includes(MARK));
    });

    it('are written for every node type and every operator of the syntax table', function () {
        assert.deepStrictEqual(Object.keys(ALLOCATION_SYNTAX_ROWS).filter((type) => !FORMS[type]), NO_FORM);
        assert.deepStrictEqual(Object.keys(FORMS).filter((type) => !ALLOCATION_SYNTAX_ROWS[type]), []);
        const operators = ['AssignmentExpression', 'UpdateExpression', 'UnaryExpression', 'BinaryExpression', 'LogicalExpression'].map((type) => accepted(type).length);
        assert.deepStrictEqual(operators, [13, 2, 7, 22, 3]);
    });

    for (const type of Object.keys(FORMS)) {
        it('find only functions of the contract: ' + type, async function () {
            let seen = 0;
            const bad = [], refused = [];
            for (let at = 0; at < FORMS[type].length; at += 24) refused.push(...await inParts(FORMS[type].slice(at, at + 24), inPlaces, (forms, r) => {
                bad.push(...r.found.map(([i, text]) => [forms[i], text]));
                seen += r.count.reduce((a, b) => a + b, 0);
            }));
            assert.deepStrictEqual(bad, []);
            // The one operator another rule of the VM refuses.
            assert.deepStrictEqual(refused, FORMS[type].filter((form) => form.includes('**')));
            assert.ok(seen > 0, 'no form of this type found any caller');
        });
    }
});

describe('builtins that run a function of the contract', function () {
    this.timeout(300000);

    // What each builtin is given in the place of its data: a callback, and an object whose every conversion, step and field is one.
    const HANDS = 'var ran=0;function g(){ran++;var c=g.caller;see(c);if(c){see(c.caller);see(c.arguments&&c.arguments.callee)}return ran%2}' +
        'var any={valueOf:g,toString:g,toJSON:g,next:g,has:g,keys:function(){return {next:g}},get size(){g();return 1},get length(){g();return 1},get 0(){g();return 1},get message(){return g()},get name(){return g()}};' +
        'any.__defineGetter__(Symbol.iterator,function(){g();return function(){g();return {next:function(){g();return {done:true}}}}});' +
        'var C=function(){g();see(arguments.callee.caller);return []};any.__defineGetter__("constructor",function(){g();return {get [Symbol.species](){g();return C}}});';
    function shapesOf(path) {
        const [receiver, args] = EXERCISES.get(path).small.map((text) => text.replace(/#/g, '7').replace(/^,/, ''));
        const own = /^(none|new)$/.test(receiver) ? 'null' : receiver;
        const given = args ? ',' + args : '';
        return ['g', 'any', 'g,1', '[1,2],g', 'any,g', 'any,any', '1,g', '"a",g', 'any,1,any'].map((a) => 'f.call(' + own + ',' + a + ')')
            .concat('f.call(any' + given + ')', 'f.call(any,g)', 'f.call(any,any)', 'f.call(g' + given + ')', 'f.call(C,any)', 'new f(any)', 'new f(g,any)', 'f(any)', 'f([any,any])');
    }

    it('show it no caller but functions of the contract', async function () {
        const bad = [], ran = new Set();
        for (const [path, price] of PRICE_TABLE) {
            if (price.class === 'refused') continue;
            const make = (shapes) => setupFor(functionExpression(path) + shapes.join()) + HANDS + 'var f=' + functionExpression(path) + ';' +
                shapes.map((shape, i) => 'ran=0;try{' + shape + '}catch(e){}report(' + i + ');count[count.length-1]=ran;').join('');
            await inParts(shapesOf(path), make, (shapes, r) => {
                bad.push(...r.found.map(([i, text]) => [path, shapes[i], text]));
                if (r.count.some((n) => n > 0)) ran.add(path);
            });
        }
        assert.deepStrictEqual(bad, []);
        const KNOWN = ['globalThis.Array.from', 'TypedArray.from', 'globalThis.Object.groupBy', 'globalThis.JSON.stringify', 'globalThis.JSON.parse', 'globalThis.Array.prototype.sort',
            'globalThis.Array.prototype.map', 'TypedArray.prototype.map', 'Iterator.prototype.reduce', 'globalThis.Map.prototype.forEach', 'globalThis.Set.prototype.union', 'String.prototype.replace', 'Function.prototype.apply'];
        assert.deepStrictEqual(KNOWN.filter((path) => !ran.has(path)), []);
        assert.ok(ran.size > 200, 'only ' + ran.size + ' builtins ran it');
    });
});
