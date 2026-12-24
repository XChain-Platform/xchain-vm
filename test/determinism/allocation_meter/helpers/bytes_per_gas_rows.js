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
 * The rows that measure bytes per gas
 *
 * Every row of the closed syntax table has rows of its own that use that form
 * as densely as gas allows, plus the allocation sweep's syntax rows; dense rows
 * repeat a form many times in one block, which pays gas once, and keep nothing.
 * Every allowed built-in is driven by the allocation sweep's function rows, and one that
 * takes an object also by a row for each object shape.
 ********************************************************************/
// @ts-nocheck
'use strict';

const fs = require('fs');
const path = require('path');
const { functionRows, syntaxRows } = require('./sweep_rows.js');
const { shapeRows } = require('./sweep_shapes.js');

// The sources a measurement depends on; the table records their hashes. Every file of
// the metering and armed harness directories counts, so a new one cannot be missed.
const ROOT = path.join(__dirname, '..', '..', '..', '..');
const sourcesIn = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? sourcesIn(dir + '/' + e.name) : (e.name.endsWith('.js') ? [dir + '/' + e.name] : [])));
const MEASURED_SOURCES = ['src/isolate.js', 'src/metering.js'].concat(sourcesIn('src/metering'), sourcesIn('src/index/armed_harness')).sort();

const many = (t, n) => Array(n || 60).fill(t).join(',');
const lots = (t, n) => Array(n).fill(t).join('');
const GROW = 'var big="\\u0800".repeat(20000),tpl=Array(4000).fill(1);';
const N = (node, name, setup, step) => ({ name: 'node ' + node + ' ' + name, node, setup, step });
const NODE_ROWS = [
    N('Program', 'baseline push', '', 'a.push(i)'),
    N('Program', 'empty step', '', ''),
    N('ExpressionStatement', 'bare reads', 'var x=1.5;', lots('x;', 40) + 'a.push(x)'),
    N('BlockStatement', 'nested blocks with let', '', '{let b1={};{let b2=[];{let b3=()=>b1;a.push(b3,b2)}}}'),
    N('EmptyStatement', 'empty statements', '', lots(';', 60) + 'a.push(i)'),
    N('ReturnStatement', 'return of a literal', 'function r(){return {p:1,q:[]}}', 'a.push([' + many('r()') + '])'),
    N('LabeledStatement', 'labelled block', '', 'L:{a.push({});break L}'),
    N('BreakStatement', 'break out of loop', '', 'for(;;){a.push([]);break}'),
    N('ContinueStatement', 'continue', '', 'for(var j=0;j<3;j++){a.push({});continue}'),
    N('IfStatement', 'branches', '', 'if(i&1)a.push({});else a.push([])'),
    N('SwitchStatement', 'cases', '', 'switch(i&3){case 0:a.push({});break;case 1:a.push([]);break;default:a.push(i*1.5)}'),
    N('SwitchCase', 'string cases', 'var ss=["a","b","c"];', 'switch(ss[i%3]){case "a":a.push("a"+i);break;case "b":a.push({});break;default:a.push(()=>1)}'),
    N('ThrowStatement', 'throw an object', '', 'try{throw {e:i}}catch(e){a.push(e)}'),
    N('ThrowStatement', 'throw a new error with a long message', GROW, 'try{throw new Error(big)}catch(e){a.push(e)}'),
    N('TryStatement', 'try finally', '', 'try{a.push({})}finally{a.push([])}'),
    N('CatchClause', 'catch with a pattern', '', 'try{throw [i,{}]}catch([p,q]){a.push(p,q)}'),
    N('CatchClause', 'catch engine error stack', '', 'try{undefined.f()}catch(e){a.push(e,e.stack)}'),
    N('WhileStatement', 'while', '', 'var w=0;while(w++<3)a.push({})'),
    N('DoWhileStatement', 'do while', '', 'var w=0;do{a.push([])}while(w++<2)'),
    N('ForStatement', 'let per iteration captured', '', 'for(let k=0;k<3;k++)a.push(()=>k)'),
    N('ForStatement', 'many let bindings captured', '', 'for(let k0=0,k1=0,k2=0,k3=0,k4=0,k5=0,k6=0,k7=0;k0<2;k0++)a.push(()=>k0+k1+k2+k3+k4+k5+k6+k7)'),
    N('ForInStatement', 'keys of a literal', '', 'for(var k in {a:1,b:2,c:3})a.push(k)'),
    N('ForInStatement', 'index keys of an array', 'var t=Array(5000).fill(1);', 'for(var k in t){a.push(k)}'),
    N('ForInStatement', 'let head captured', '', 'for(let k in {a:1,b:2})a.push(()=>k)'),
    N('ForOfStatement', 'array values', 'var t=[1,2,3];', 'for(var x of t)a.push(x)'),
    N('ForOfStatement', 'string chars', GROW, 'for(var x of big){a.push(x)}'),
    N('ForOfStatement', 'destructured map entries', 'var m=new Map([[1,{}],[2,[]]]);', 'for(var [k,v] of m)a.push(k,v)'),
    N('FunctionDeclaration', 'declared in a block', '', '{function fd(){return 1}a.push(fd)}'),
    N('FunctionDeclaration', 'many declared in a block', '', '{' + Array.from({ length: 20 }, (_, j) => 'function f' + j + '(){}').join('') + 'a.push(' + Array.from({ length: 20 }, (_, j) => 'f' + j).join(',') + ')}'),
    N('FunctionExpression', 'with prototype read', '', 'var h=function(){};a.push(h,h.prototype)'),
    N('FunctionExpression', 'closure over many', 'var c0=1,c1=2,c2=3;', 'a.push([' + many('function(){return c0+c1+c2}') + '])'),
    N('ArrowFunctionExpression', 'arrows', '', 'a.push([' + many('()=>i') + '])'),
    N('VariableDeclaration', 'let and const', '', 'let x1={};const x2=[];a.push(x1,x2)'),
    N('VariableDeclarator', 'many declarators', '', 'var ' + Array.from({ length: 20 }, (_, j) => 'v' + j + '={}').join(',') + ';a.push(' + Array.from({ length: 20 }, (_, j) => 'v' + j).join(',') + ')'),
    N('ClassDeclaration', 'class with many methods', '', 'class Q{' + Array.from({ length: 30 }, (_, j) => 'm' + j + '(){}').join('') + '}a.push(Q)'),
    N('ClassExpression', 'class expression static and accessors', '', 'a.push(class{static s(){} get g(){return 1} set g(v){} m(){}})'),
    N('ClassBody', 'empty class bodies', '', 'a.push([' + many('class{}', 30) + '])'),
    N('MethodDefinition', 'computed method names', 'var mk="m";', 'a.push(class{[mk+i](){}})'),
    N('MethodDefinition', 'constructor with this writes', 'class K{constructor(){this.a=1;this.b=2;this.c=3}}', 'a.push([' + many('new K') + '])'),
    N('Identifier', 'global reads', 'globalThis.gv={};', 'a.push([' + many('gv') + '])'),
    N('Literal', 'regexp literal', '', 'a.push([' + many('/a(b+)c[d-f]*/g', 20) + '])'),
    N('Literal', 'long regexp literal', '', 'a.push(/' + 'abcdefgh'.repeat(60) + '/g)'),
    N('Literal', 'regexp literal exec', 'var rs="abbbc".repeat(10);', 'var re=/a(b+)c/g;a.push(re.exec(rs))'),
    N('Literal', 'double literals', '', 'a.push([' + many('1.5') + '])'),
    N('Literal', 'string literals', '', 'a.push([' + many('"abc\\u0800"') + '])'),
    N('ThisExpression', 'this in a method', 'var ob={m(){return [this]}};', 'a.push(ob.m())'),
    N('Super', 'super method call', 'class K{m(){return {}}}class L extends K{m(){return [super.m()]}}var l=new L;', 'a.push(l.m())'),
    N('Super', 'super constructor call', 'class K{constructor(x){this.x=x}}class L extends K{constructor(){super({})}}', 'a.push(new L)'),
    N('ArrayExpression', 'long array literal of doubles', '', 'a.push([' + many('1.5', 1000) + '])'),
    N('ArrayExpression', 'long array literal of objects', '', 'a.push([' + many('{}', 300) + '])'),
    N('ObjectExpression', 'wide literal', '', 'a.push({' + Array.from({ length: 200 }, (_, j) => 'p' + j + ':' + j + '.5').join(',') + '})'),
    N('ObjectExpression', 'numeric keys far apart', '', 'a.push({0:1,300:1})'),
    N('ObjectExpression', 'numeric key large', '', 'a.push({0:1,100000:1})'),
    N('Property', 'shorthand and methods', 'var x=1,y=2;', 'a.push({x,y,m(){},get g(){return 1}})'),
    N('Property', 'computed string keys', GROW, 'a.push({[big+i]:1})'),
    N('SpreadElement', 'spread string', GROW, 'a.push([...big])'),
    N('SpreadElement', 'spread into call', 'var sp=Array(100).fill(1);function g(){return arguments}', 'a.push(g(...sp))'),
    N('UnaryExpression', 'heap number results', 'var x=1.5;', 'a.push([' + many('-x') + '])'),
    N('UnaryExpression', 'typeof and void', 'var x={};', 'a.push([' + many('typeof x') + '])'),
    N('UnaryExpression', 'delete named key', '', 'var o={a:1,b:2,c:3};delete o.a;a.push(o)'),
    N('UpdateExpression', 'member update new names', 'var o=globalThis.uo={};', 'o["n"+i]++'),
    N('UpdateExpression', 'double update', 'var o={x:0.5};', 'a.push(o.x++)'),
    N('BinaryExpression', 'double arithmetic', 'var x=1.5;', 'a.push([' + many('x*i+0.25') + '])'),
    N('BinaryExpression', 'string concat', GROW, 'a.push(big+i)'),
    N('BinaryExpression', 'in and instanceof', 'var o={a:1};', 'a.push([' + many('("a" in o)') + '])'),
    N('LogicalExpression', 'default objects', 'var z=null;', 'a.push([' + many('z||{}') + '])'),
    N('LogicalExpression', 'nullish arrays', 'var z=null;', 'a.push([' + many('z??[]') + '])'),
    N('AssignmentExpression', 'named store', 'var o=globalThis.so={};', 'o["k"+i]=i'),
    N('AssignmentExpression', 'compound concat', GROW + 'var o={s:""};', 'o.s=big;o.s+=i;a.push(o.s)'),
    N('AssignmentExpression', 'destructuring assignment', 'var p,q;', '[p,q]=[{},[]];a.push(p,q)'),
    N('AssignmentExpression', 'index store grows array', 'var b=globalThis.ib=[];', 'b[b.length]=i*1.5'),
    N('MemberExpression', 'index store far', '', 'var b=[];b[5000]=1;a.push(b)'),
    N('MemberExpression', 'length store', '', 'var b=[];b.length=8000;a.push(b)'),
    N('MemberExpression', 'computed read of a string char', GROW, 'a.push(big[i%20000])'),
    N('ConditionalExpression', 'choose objects', '', 'a.push([' + many('i&1?{}:[]') + '])'),
    N('CallExpression', 'call returning arguments', 'function g(){return arguments}', 'a.push([' + many('g(1,2,3)') + '])'),
    N('CallExpression', 'method call chain', 'var ob={m(){return {}}};', 'a.push([' + many('ob.m()') + '])'),
    N('NewExpression', 'new with arguments', 'function C(a,b,c){this.a=a;this.b=b;this.c=c}', 'a.push([' + many('new C(i,i,i)') + '])'),
    N('NewExpression', 'new Array of length', '', 'a.push(new Array(8000))'),
    N('SequenceExpression', 'sequences', '', 'a.push([' + many('({},[],i)') + '])'),
    N('TemplateLiteral', 'long template', GROW, 'a.push(`${big}${i}${big}`)'),
    N('TemplateElement', 'many quasis', '', 'a.push(`' + Array.from({ length: 40 }, (_, j) => 'q' + j + '${i}').join('') + '`)'),
    N('TaggedTemplateExpression', 'tagged', 'function tag(s,...v){return [s,v]}', 'a.push(tag`a${i}b${i}c`)'),
    N('ChainExpression', 'optional calls', 'var ob={m(){return {}}};', 'a.push([' + many('ob?.m?.()') + '])'),
    N('ObjectPattern', 'object pattern', 'var src={x:{},y:[]};', 'var {x,y}=src;a.push({x,y})'),
    N('ObjectPattern', 'object rest', 'var src={};for(var j=0;j<100;j++)src["k"+j]=j;', 'var {k0,...r}=src;a.push(r)'),
    N('ArrayPattern', 'array pattern', '', 'var [p,q,r]=[{},[],i];a.push(p,q,r)'),
    N('ArrayPattern', 'array pattern of a string', GROW, 'var [c0,c1,...cr]=big;a.push(cr)'),
    N('AssignmentPattern', 'default values', '', 'var {x={},y=[]}={};a.push(x,y)'),
    N('AssignmentPattern', 'default params', 'function g(x={},y=[]){return [x,y]}', 'a.push(g())'),
    N('RestElement', 'rest params', 'function g(...r){return r}', 'a.push(g(' + many('i', 50) + '))'),
    N('RestElement', 'array rest of a big array', GROW, 'var [x,...r]=tpl;a.push(r)'),
    // Forms the native depth rule rewrites: constructors a derived class leaves out, parameter
    // lists that run code, instanceof over bound functions and calls through a run-time key.
    N('ClassDeclaration', 'derived class without a constructor', 'class K{}', 'class Q extends K{}a.push(Q)'),
    N('ClassExpression', 'derived classes without a constructor', 'class K{}', 'a.push([' + many('class extends K{}', 30) + '])'),
    N('NewExpression', 'default constructor', 'class K{}class L extends K{}', 'a.push([' + many('new L') + '])'),
    N('NewExpression', 'chain of default constructors', 'class K{}for(var c=0;c<20;c++)K=class extends K{};', 'a.push(new K(i,i,i))'),
    N('NewExpression', 'default constructors passing many arguments', 'class K{}for(var c=0;c<4;c++)K=class extends K{};var sp=Array(1000).fill(1);', 'a.push(new K(...sp))'),
    N('NewExpression', 'default constructor of a native', 'class L extends Array{}var sp=Array(500).fill(1);', 'a.push(new L(...sp))'),
    N('AssignmentPattern', 'default parameters that run code', 'function d(){return {}}function g(x=d(),y=d()){return x}', 'a.push([' + many('g()', 20) + '])'),
    N('ObjectPattern', 'object pattern parameter', 'function g({x,y}){return x}var v={x:{},y:1};', 'a.push([' + many('g(v)', 20) + '])'),
    N('ArrayPattern', 'array pattern parameter', 'function g([x,y]){return x}var v=[{},1];', 'a.push([' + many('g(v)', 20) + '])'),
    N('FunctionExpression', 'closures with a pattern parameter', '', 'a.push([' + many('function({x}){return x}', 30) + '])'),
    N('ArrowFunctionExpression', 'arrows with a default that runs code', '', 'a.push([' + many('(x=[])=>x', 30) + '])'),
    N('ArrowFunctionExpression', 'arrow kept by a default parameter', 'var g=(x=()=>x)=>x;', 'a.push([' + many('g()', 20) + '])'),
    N('MethodDefinition', 'method with a pattern parameter', 'class K{}', 'a.push(class extends K{m({x}){return x}})'),
    N('MethodDefinition', 'constructor with a default that runs code', 'class K{constructor(x={}){this.x=x}}class L extends K{}', 'a.push([' + many('new L', 20) + '])'),
    N('BinaryExpression', 'instanceof over bound functions', 'var B=function(){};for(var c=0;c<40;c++)B=B.bind();var o={};', 'a.push([' + many('o instanceof B', 20) + '])'),
    N('CallExpression', 'call through a run-time key', 'var ob={m(){return {}}},mk="m";', 'a.push([' + many('ob[mk]()') + '])'),
];
// Existing allocation-form rows and the node types they exercise.
const SYN_NODE = (name) => {
    const n = name.replace(/^syntax /, '');
    if (/class/.test(n)) return 'ClassExpression';
    if (/arguments/.test(n)) return 'CallExpression';
    if (/template/.test(n)) return /tagged/.test(n) ? 'TaggedTemplateExpression' : 'TemplateLiteral';
    if (/spread/.test(n)) return 'SpreadElement';
    if (/rest/.test(n)) return 'RestElement';
    if (/destructuring/.test(n)) return 'ArrayPattern';
    if (/for of/.test(n)) return 'ForOfStatement';
    if (/for in/.test(n)) return 'ForInStatement';
    if (/function|arrow|scope/.test(n)) return /arrow/.test(n) ? 'ArrowFunctionExpression' : 'FunctionExpression';
    if (/concat|number/.test(n)) return 'BinaryExpression';
    if (/error/.test(n)) return 'CatchClause';
    if (/instance|derived/.test(n)) return 'NewExpression';
    if (/write|delete|key|name/.test(n)) return /delete/.test(n) ? 'UnaryExpression' : 'MemberExpression';
    if (/array literal/.test(n)) return 'ArrayExpression';
    if (/literal|prototype/.test(n)) return 'ObjectExpression';
    if (/string index|primitive/.test(n)) return 'MemberExpression';
    return 'Program';
};

const S = 'var x=1.5,y=2.5,n=3,m=5,s="ab",t="cd",o={p:1,q:2},z,F=Object;function f(){}var ar=[1,2,3];';
const repeat = (e, k) => Array(k || 60).fill(e).join(';');
const DENSE_ROWS = [];
const D = (node, name, expr, setup) => DENSE_ROWS.push({ name: 'dense ' + node + ' ' + name, node, setup: S + (setup || ''), step: repeat(expr) });
for (const op of ['-', '+', '!', '~']) D('UnaryExpression', op + 'x', 'z=' + op + 'x');
D('UnaryExpression', 'typeof', 'z=typeof x'); D('UnaryExpression', 'void', 'z=void x'); D('UnaryExpression', 'delete', 'z=delete o.r');
for (const op of ['==', '!=', '===', '!==', '<', '<=', '>', '>=', '<<', '>>', '>>>', '+', '-', '*', '/', '%', '|', '^', '&', '**']) {
    D('BinaryExpression', 'double ' + op, 'z=x' + op + 'y'); D('BinaryExpression', 'int ' + op, 'z=n' + op + 'm');
}
D('BinaryExpression', 'string +', 'z=s+t'); D('BinaryExpression', 'string <', 'z=s<t'); D('BinaryExpression', 'string ==', 'z=s==t');
D('BinaryExpression', 'mixed +', 'z=s+x'); D('BinaryExpression', 'in', 'z="p" in o'); D('BinaryExpression', 'instanceof', 'z=o instanceof F');
for (const op of ['=', '+=', '-=', '*=', '/=', '%=', '<<=', '>>=', '>>>=', '|=', '^=', '&=', '**=']) {
    D('AssignmentExpression', 'local ' + op, 'z=1.5;z' + op + 'y'); D('AssignmentExpression', 'member ' + op, 'o.p=1.5;o.p' + op + 'y');
}
D('AssignmentExpression', 'index =', 'ar[1]=x'); D('AssignmentExpression', 'string +=', 'z="a";z+=s');
for (const op of ['++', '--']) { D('UpdateExpression', 'local ' + op, 'z=x;z' + op); D('UpdateExpression', 'member ' + op, 'o.p' + op); D('UpdateExpression', 'prefix ' + op, op + 'o.q'); }
for (const op of ['||', '&&', '??']) D('LogicalExpression', op, 'z=x' + op + 'y');
D('ConditionalExpression', '?:', 'z=x?y:n'); D('MemberExpression', 'read', 'z=o.p'); D('MemberExpression', 'computed read', 'z=ar[1]');
D('MemberExpression', 'string char', 'z=s[1]'); D('CallExpression', 'empty call', 'f()'); D('CallExpression', 'call with args', 'f(x,y,n)');
D('CallExpression', 'method call', 'ar.indexOf(2)'); D('ChainExpression', 'optional read', 'z=o?.p'); D('SequenceExpression', 'seq', 'z=(x,y)');
D('Identifier', 'read', 'z=x'); D('Literal', 'number', 'z=1.25'); D('ThisExpression', 'this', 'z=this');
D('IfStatement', 'if', 'if(x)z=1'); D('LabeledStatement', 'label', 'L:{break L}'); D('BlockStatement', 'let block', '{let b=x}');
D('ArrowFunctionExpression', 'immediate', 'z=(()=>1)()', ''); D('TemplateLiteral', 'short', 'z=`${n}`');
D('ForStatement', 'inner loop', 'for(var j=0;j<2;j++);'); D('WhileStatement', 'inner while', 'var w=0;while(w<2)w++');

// A run that does nothing but start: its allocation is subtracted from every row.
const BOOT_ROW = { name: 'boot only', setup: 'return 0', step: '' };

const syntaxMeasureRows = () => NODE_ROWS.concat(DENSE_ROWS, syntaxRows().map((r) => ({ ...r, node: SYN_NODE(r.name) })));
// The price table path a function row drives: its name less the form, size and count.
const builtinOf = (name) => name.replace(/ (direct|call|apply|bind) (small|large|dense|sparse|wide|nested|shared) x\d+( \d+)?( dropped)?$/, '');
// The same calls with every result dropped: no slot is paid for, so all of it is garbage.
const droppedRow = (r) => ({ ...r, name: r.name + ' dropped', garbageOnly: true,
    step: r.step.replace(/a\.push\(\[(.*)\]\)/s, '($1)').replace(/^(try\{)?a\.push\((.*?)\)(\}catch\(e\)\{a\.push\(e\)\})?$/s, '$1($2)$3').replace('catch(e){a.push(e)}', 'catch(e){}') });
const builtinMeasureRows = () => {
    const rows = functionRows();
    const plain = rows.filter((r) => / (direct|call) (small x60|large x1)$/.test(r.name));
    return rows.concat([...new Map(plain.map((r) => [r.name, r])).values()].map(droppedRow), shapeRows()).map((r) => ({ ...r, fn: builtinOf(r.name) }));
};

module.exports = { MEASURED_SOURCES, BOOT_ROW, syntaxMeasureRows, builtinMeasureRows, builtinOf };
