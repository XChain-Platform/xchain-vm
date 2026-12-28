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
 * Enumerate what a contract callback can reach while a built-in runs it.
 *
 * Each case makes one built-in run contract code: a callback, a conversion, an
 * accessor, an iterator step or a constructor. The first time it runs, that code
 * records its receiver, its arguments, its caller and theirs, and every call site
 * of a stack trace; a walk like surface_walk.js then follows them. The poisoned
 * form first plants traps under call, apply, bind and every other name a contract
 * can still write on the functions it reaches, so harness code that looks one up
 * hands itself over. A function is a finding when the plain walk did not reach it
 * and the contract did not make it.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { createVM, execute } = require('../../../fuzz/helpers/harness.js');
const { SEEDS } = require('./surface_walk.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'callback-surface' };

const each = (names, make) => names.split(' ').map((n) => [n, make(n)]);
const WALKERS = 'map filter forEach reduce reduceRight some every find findIndex findLast findLastIndex';
const NUMBERS = '{valueOf:planted,toString:planted}', TEXT = '{toString:planted,valueOf:planted}';
// planted is a callback, a getter, a conversion and an iterator step at once: whatever runs
// it gets a value that lets the built-in go on. IT is an iterable whose every step is planted.
const CASES = [].concat(
    each(WALKERS + ' flatMap', (n) => '[3,1,2].' + n + '(planted,[])'),
    each(WALKERS, (n) => 'new Uint8Array([3,1,2]).' + n + '(planted,0)').map(([n, c]) => ['typed ' + n, c]),
    each('map filter forEach reduce some every find flatMap', (n) => '[...[1,2].values().' + n + '(planted)||[]]').map(([n, c]) => ['iterator ' + n, c]),
    each('sort toSorted', (n) => '[3,1,2].' + n + '(planted)'), each('sort toSorted', (n) => '[{toString:planted},{toString:planted}].' + n + '()').map(([n, c]) => [n + ' text', c]),
    each('sort toSorted', (n) => 'new Uint8Array([3,1]).' + n + '(planted)').map(([n, c]) => ['typed ' + n, c]),
    each('replace replaceAll', (n) => '"abab".' + n + '("a",planted)'), each('replace replaceAll', (n) => '"ab".' + n + '(' + TEXT + ',' + TEXT + ')').map(([n, c]) => [n + ' text', c]),
    each('replace replaceAll split', (n) => '"ab".' + n + '({[Symbol.' + n.replace('All', '') + ']:planted},1)').map(([n, c]) => [n + ' symbol', c]),
    each('concat indexOf includes startsWith endsWith lastIndexOf split', (n) => '"ab".' + n + '(' + TEXT + ')'),
    each('repeat at charAt charCodeAt codePointAt slice substr substring', (n) => '"ab".' + n + '(' + NUMBERS + ')'),
    each('padStart padEnd', (n) => '"ab".' + n + '(' + NUMBERS + ',' + TEXT + ')'),
    each('anchor link big fontsize', (n) => '"ab".' + n + '(' + TEXT + ')'), each('trim toUpperCase repeat', (n) => 'S.' + n + '.call(' + TEXT + ',1)').map(([n, c]) => [n + ' receiver', c]),
    each('at with fill slice splice toSpliced copyWithin indexOf flat', (n) => '[1,2,3].' + n + '(' + NUMBERS + ',' + NUMBERS + ')').map(([n, c]) => ['array ' + n, c]),
    each('at with fill slice subarray set', (n) => 'new Uint8Array(3).' + n + '(' + (n === 'set' ? '{length:1,get 0(){return planted.call(this)}}' : NUMBERS) + ',' + NUMBERS + ')').map(([n, c]) => ['typed ' + n, c]),
    each('join toString', (n) => '[{toString:planted}].' + n + '(' + TEXT + ')'),
    each('map filter slice concat splice flat flatMap', (n) => 'var q=[1,2];q.constructor={[Symbol.species]:function(){planted.apply(this,arguments);return []}};q.' + n + '(' + (/map|filter/i.test(n) ? 'planted' : '0') + ')').map(([n, c]) => ['species ' + n, c]),
    each('indexOf includes slice concat map forEach join reverse push pop shift unshift splice toReversed', (n) => 'Array.prototype.' + n + '.call({length:1,get 0(){planted.call(this);return 1},set 0(v){planted.call(this,v)}},planted)').map(([n, c]) => ['generic ' + n, c]),
    each('keys values entries assign getOwnPropertyDescriptors getOwnPropertyNames freeze', (n) => 'Object.' + n + '({get a(){return planted.call(this)},b:1},{get a(){return planted.call(this)}})'),
    each('Set Map WeakSet WeakMap', (n) => 'new ' + n + '(IT)'), each('Set Map', (n) => 'new ' + n + '([[1,2]]).forEach(planted)').map(([n, c]) => ['forEach ' + n, c]),
    each('union intersection difference symmetricDifference isSubsetOf isSupersetOf isDisjointFrom', (n) => 'new Set([1,2]).' + n + '({get size(){planted.call(this);return 2},has:planted,keys:function(){planted.call(this);return IT[Symbol.iterator]()}})'),
    each('max min floor round abs', (n) => 'Math.' + n + '(' + NUMBERS + ',' + NUMBERS + ')'),
    each('Number String Boolean parseInt parseFloat isNaN isFinite encodeURIComponent decodeURI escape unescape Symbol Array Error', (n) => n + '(' + NUMBERS + ')'),
    each('Error TypeError Uint8Array ArrayBuffer String Number', (n) => 'new ' + n + '(' + NUMBERS + ')').map(([n, c]) => ['new ' + n, c]),
    each('fromCharCode fromCodePoint', (n) => 'String.' + n + '(' + NUMBERS + ')'), each('toFixed toPrecision toString toExponential', (n) => '(5).' + n + '(' + NUMBERS + ')').map(([n, c]) => ['number ' + n, c]),
    each('call apply bind', (n) => 'planted.' + n + '({},[1])' + (n === 'bind' ? '(2)' : '')),
    each('__defineGetter__ __defineSetter__ hasOwnProperty propertyIsEnumerable', (n) => '({}).' + n + '(' + TEXT + ',planted)'),
    each('stringify parse', (n) => 'JSON.' + n + '(' + (n === 'parse' ? '"[1,{\\"a\\":2}]"' : '{a:[1,{b:2}]}') + ',planted)'),
    [
        ['toJSON', 'JSON.stringify({a:{toJSON:planted},b:[{toJSON:planted}]})'], ['stringify getter', 'JSON.stringify({get a(){return planted.call(this)},b:{get c(){return planted.call(this)}}})'],
        ['stringify nested', 'JSON.stringify({toJSON:function(){return JSON.stringify({toJSON:planted})}})'], ['stringify list', 'JSON.stringify({a:1},[' + 'new String("a")],{toString:planted,valueOf:planted})'],
        ['parse text', 'JSON.parse({toString:planted})'], ['Array.from', 'Array.from([1,2],planted)'], ['Array.from iterable', 'Array.from(IT)'],
        ['Array.from length', 'Array.from({get length(){planted.call(this);return 2},get 0(){return planted.call(this)}})'], ['Uint8Array.from', 'Uint8Array.from([1,2],planted)'],
        ['Uint8Array.from iterable', 'Uint8Array.from(IT)'], ['Object.groupBy', 'Object.groupBy([1,2],planted)'], ['Map.groupBy', 'Map.groupBy([1,2],planted)'],
        ['Object.groupBy iterable', 'Object.groupBy(IT,planted)'], ['fromEntries', 'Object.fromEntries(IT)'], ['array spread', '[...IT]'], ['call spread', 'planted(...IT)'],
        ['object spread', '({...{get a(){return planted.call(this)}}})'], ['array rest', 'var [x,...r]=IT'], ['object rest', 'var {x,...r}={get a(){return planted.call(this)}}'],
        ['for of', 'for(var x of IT){planted(x);break}'], ['toArray', 'Iterator.from(IT).toArray()'], ['iterator drop', '[1].values().drop(' + NUMBERS + ')'],
        ['plus', '({valueOf:planted})+1'], ['minus', '({valueOf:planted})-1'], ['template', '`${{toString:planted}}`'], ['tagged template', 'planted`a${1}b`'], ['tagged method', '({q:planted}).q`a${1}b`'],
        ['computed key', '({})[{toString:planted}]'], ['toPrimitive', 'String({[Symbol.toPrimitive]:planted})'], ['compound key', 'var o={a:"x"};o[{toString:function(){planted();return "a"}}]+="y"'],
        ['setter', '({set a(v){planted.call(this,v)}}).a="x"+1'], ['setter concat', 'var o={get a(){planted.call(this);return "x"},set a(v){planted.call(this,v)}};o.a+="y"'],
        ['length write', '[].length={valueOf:planted}'], ['hasInstance', '({}) instanceof ({[Symbol.hasInstance]:planted})'], ['new', 'new planted(1)'], ['class', 'new (class extends Array{constructor(){super(1);planted.call(this)}})'],
        ['caught', 'try{null.x}catch(e){planted(e)}'], ['concat spreadable', '[].concat({length:1,get [Symbol.isConcatSpreadable](){return planted.call(this)}})'],
        ['toStringTag', 'Object.prototype.toString.call({get [Symbol.toStringTag](){return planted.call(this)}})'], ['error text', 'Error.prototype.toString.call({get name(){return planted.call(this)},message:{toString:planted}})'],
        ['raw', 'String.raw({raw:{length:2,get 0(){return planted.call(this)}}},{toString:planted})'], ['data view', 'new DataView(new ArrayBuffer(8)).setInt8(' + NUMBERS + ',' + NUMBERS + ')'],
        ['resize', 'new ArrayBuffer(2,{get maxByteLength(){planted.call(this);return 8}}).resize(' + NUMBERS + ')'], ['log', 'xchain.log({toString:planted,toJSON:planted})'], ['state set', 'xchain.state.set("w",{toJSON:planted,get a(){return planted.call(this)}})'],
        ['math', 'xchain.math.add({toString:planted},"1")'], ['emit', 'xchain.emit.send({get a(){return planted.call(this)},toJSON:planted})'], ['require', 'xchain.require(false,{toString:planted})'],
    ]);


// The walk and the planted code. Text of a function the contract made names planted or traps.
const SETUP = 'var S=String.prototype,done=false,steps=0,found=[],ids=new Map(),rows=[],queue=[],known=false,traps=0,undo=[];' +
    'var fp=Object.getPrototypeOf(function(){}),text=fp.call.bind(fp.toString),getter=Object.prototype.__defineGetter__;' +
    'function made(v){var s=text(v);return s.indexOf("planted")>=0||s.indexOf("traps")>=0}' +
    'function add(path,v){if(v===null||(typeof v!=="object"&&typeof v!=="function")||ids.has(v))return;' +
    'ids.set(v,path);if(typeof v==="function"&&known){if(made(v))return;rows.push(path)}queue.push(v);}' +
    'function walk(){while(queue.length){var o=queue.pop(),path=ids.get(o),keys=Object.getOwnPropertyNames(o).concat(Object.getOwnPropertySymbols(o));' +
    'for(var i=0;i<keys.length;i++){var k=keys[i],d=Object.getOwnPropertyDescriptor(o,k);if(!d)continue;var label=path+"."+String(k);' +
    'if("value" in d)add(label,d.value);else{add("get "+label,d.get);add("set "+label,d.set);}}add("proto("+path+")",Object.getPrototypeOf(o));}}' +
    'function see(path,v){if(found.length<4000)found[found.length]=[path,v]}' +
    'function peek(name,f){try{var c=f.caller;see(name+".caller",c);if(c){see(name+".caller.arguments",c.arguments);see(name+".caller.caller",c.caller)}}catch(e){see(name+".caller error",e)}' +
    'try{see(name+".arguments",f.arguments)}catch(e){see(name+".arguments error",e)}}' +
    'function planted(){steps++;if(!done){done=true;see("this",this);for(var i=0;i<arguments.length;i++)see("arg"+i,arguments[i]);see("callee",arguments.callee);peek("planted",planted);' +
    'try{null.x}catch(e){see("error",e);see("stack",e.stack)}' +
    'try{Error.prepareStackTrace=sites}catch(e){}try{see("trace",new Error("x").stack)}catch(e){see("trace error",e)}' +
    'try{var h={};Error.captureStackTrace(h,planted);see("captured",h)}catch(e){see("capture error",e)}}return steps%2}' +
    'function sites(planted,list){for(var i=0;i<list.length;i++){see("site",list[i]);try{see("site.getFunction",list[i].getFunction());see("site.getThis",list[i].getThis())}catch(e){}}return list}' +
    'var IT={[Symbol.iterator]:function(){planted.call(this);var n=0;return {next:function(){planted.apply(this,arguments);return {done:n++>1,value:[n,n]}},return:function(){planted.call(this);return {}}}}};';

// A trap under every name a contract can still write on a function or method holder it
// reached, each recording its first calls, and own call, apply and bind accessors on every function that takes one.
const POISON = 'function trap(name,orig){var seen=0,t=function(){traps++;if(seen<3){seen++;see(name+" trap this",this);for(var i=0;i<arguments.length;i++)see(name+" trap arg"+i,arguments[i]);peek(name+" trap",t)}' +
    'return orig===null?undefined:nstApply(orig,this,arguments)};return t}' +
    'var nstApply=fp.call.bind(fp.apply),all=[];ids.forEach(function(path,v){all[all.length]=v});' +
    'for(var i=0;i<all.length;i++){var o=all[i],ks=typeof o==="function"?["call","apply","bind"]:[];' +
    'if(o===globalThis||o===planted||o===IT)continue;' +
    'for(var j=0;j<ks.length;j++)try{(function(t,k,o){getter.call(o,k,function(){"traps";return t});undo[undo.length]=function(){delete o[k]}})(trap(ks[j],fp[ks[j]]),ks[j],o)}catch(e){}' +
    'if(typeof o==="function")continue;var names=Object.getOwnPropertyNames(o);' +
    'for(var j=0;j<names.length;j++){var d=Object.getOwnPropertyDescriptor(o,names[j]);if(!d||!d.writable||typeof d.value!=="function"||made(d.value))continue;' +
    '(function(o,k,v,t){try{o[k]=t;undo[undo.length]=function(){o[k]=v}}catch(e){}})(o,names[j],d.value,trap(names[j],d.value));}}';

function source(call, poisoned) {
    return 'module.exports=function(){' + SETUP +
        SEEDS.map(([name, expr]) => 'try{add(' + JSON.stringify(name) + ',' + expr + ')}catch(e){}').join(';') + ';walk();known=true;' +
        'function act(){"planted";' + call + '}var failed="";' + (poisoned ? POISON : '') +
        'try{act()}catch(e){failed=String(e&&e.message)}for(var u=undo.length-1;u>=0;u--)undo[u]();' +
        'for(var i=0;i<found.length;i++)add(found[i][0],found[i][1]);walk();return JSON.stringify([rows,steps,traps,failed])};';
}

// Per case: the functions the walk had not reached before, how often the planted code ran,
// how many times a trap did, and the message the built-in ended with.
async function walkCallbacks(poisoned, cases) {
    const vm = createVM({ maxCpuTimeMs: 60000, gasCeiling: 100000000 }), out = [];
    vm.beginBlock();
    try {
        for (const [name, call] of cases || CASES) {
            const r = await execute(vm, source(call, poisoned), { network: 'regtest', blockContext: BLOCK });
            if (r.error) { out.push({ name, error: String(r.error) }); continue; }
            const [rows, steps, traps, failed] = JSON.parse(JSON.parse(r.returnValue));
            out.push({ name, rows, steps, traps, failed });
        }
    } finally { vm.endBlock(); }
    return out;
}

module.exports = { CASES, walkCallbacks };

if (require.main === module) walkCallbacks(process.argv[2] === 'poisoned').then((out) => {
    process.stdout.write(JSON.stringify(out) + '\n');
}).catch((e) => { process.stderr.write(e.stack + '\n'); process.exitCode = 1; });
