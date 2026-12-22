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
 * How the allocation sweep drives each function of the price table
 *
 * One [receiver, arguments] pair per function for a small input and, where the
 * result can follow the input, one for a large input. '#' stands for a number
 * that differs in every call. Large strings hold the characters each encoder
 * expands the most, and large numbers the ones with the longest digits.
 ********************************************************************/
// @ts-nocheck
'use strict';

// Setup variables, declared only for the rows that name them. 'w' is a character
// that takes three bytes in UTF-8.
const VARIABLES = {
    sm: '"ab\\u0390"', f1: 'function(x){return x}', yes: 'function(){return true}', arr: '[1,2,3]', u: 'new Uint8Array(8)',
    m: 'new Map([[1,2]])', st: 'new Set([1])', wm: 'new WeakMap()', ws: 'new WeakSet()', o: '{a:1}', key: '{}',
    err: 'new Error("x")', sy: 'Symbol("d")', ab: 'new ArrayBuffer(16)', dv: 'new DataView(ab)',
    rb: 'new ArrayBuffer(8,{maxByteLength:64})', long: '{length:1000000000}', itA: 'Array.prototype.values.call(long)',
    itE: 'Array.prototype.entries.call(long)', itS: '""[Symbol.iterator]()', itM: 'm.keys()', itT: 'st.values()',
    itH: 'itA.map(f1)', itW: 'Iterator.from({next:function(){return {done:false,value:1}}})',
    itN: 'function(){return Array.prototype.values.call(arr)}', pa: '[[1,2]]', ag: 'function(){return arguments}',
    segs: '[["e",1]]', tgts: '[["p",["q",1]]]',
    big: '"\\u0800".repeat(20000)', low: '"\\u0390".repeat(20000)', bigA: 'Array(4000).fill(1)', bigU: 'new Uint8Array(20000)',
    bigB: 'new ArrayBuffer(20000)', bigO: 'Object.fromEntries(Array(128).fill(0).map(function(x,j){return ["k"+j,j]}))',
    pairs: 'Array(300).fill(0).map(function(x,j){return [j*0.7,j]})', bigM: 'new Map(pairs)',
    bigS: 'new Set(Array(300).fill(0).map(function(x,j){return j*0.7}))', esc: '"%u0800".repeat(4000)',
    uri: '"%E0%A0%80".repeat(2000)', js: 'JSON.stringify(Array(400).fill({}))', bigE: 'new Error(big)', bigY: 'Symbol(big)',
    half: 'Array(2000).fill(1.5)', tagged: '{[Symbol.toStringTag]:big}', big5: 'Array(5).fill("\\u0800".repeat(4000))',
    bigF: '({[big]:function(){}})[big]', named: 'function named(a,b){return a}', segsBig: '[["s",bigA],["s",bigA]]',
    tgtsBig: '[["s",bigO],["s",bigO]]',
};

// The declarations a row's code needs, in order.
function setupFor(code) {
    const names = Object.keys(VARIABLES), need = new Set();
    const visit = (text) => names.forEach((n) => {
        if (!need.has(n) && new RegExp('(^|[^\\w$."])' + n + '(?![\\w$"])').test(text)) { need.add(n); visit(VARIABLES[n]); }
    });
    visit(code);
    return names.filter((n) => need.has(n)).map((n) => 'var ' + n + '=' + VARIABLES[n] + ';').join('');
}

const S = 'String.prototype', A = 'globalThis.Array.prototype', T = 'TypedArray.prototype', O = 'globalThis.Object', G = 'globalThis';
const P = 'proto(Function.prototype)', F = 'Function.prototype', I = 'Iterator.prototype', B = 'globalThis.ArrayBuffer.prototype';
const M = G + '.Map.prototype', E = G + '.Set.prototype', N = 'Number.prototype', D = G + '.DataView.prototype', X = G + '.xchain';

const EXERCISES = new Map();
// names: method names of one holder; small and large: [receiver, arguments].
function drive(holder, names, small, large, prefix) {
    for (const n of names.split(' ')) EXERCISES.set((prefix || '') + holder + (n[0] === '[' ? n : (n ? '.' + n : '')), { small, large });
}

// Constructors and global functions, called as functions.
drive(G, 'Object', ['none', '#'], ['none', 'big']);
drive(G, 'Array', ['none', ''], ['none', '4000']);
drive(G, 'Number Boolean', ['none', '#'], ['none', 'big']);
drive(G, 'parseFloat parseInt isFinite isNaN', ['none', '"1.5"'], ['none', 'big']);
drive(G, 'String', ['none', '#*1.000000119'], ['none', 'bigY']);
drive(G, 'Symbol', ['none', '"d"'], ['none', 'big']);
drive(G, 'Error EvalError RangeError ReferenceError SyntaxError TypeError URIError', ['none', '#'], ['none', 'big']);
drive(G, 'AggregateError', ['none', '[],#'], ['none', 'bigA,"x"']);
drive(G, 'ArrayBuffer Uint8Array Int8Array Uint16Array Int16Array Uint32Array Int32Array Uint8ClampedArray', ['none', '1'], ['none', '20000']);
drive(G, 'Map', ['none', ''], ['none', 'pairs']);
drive(G, 'Set', ['none', ''], ['none', 'bigA']);
drive(G, 'WeakMap WeakSet', ['none', ''], ['none', '[]']);
drive(G, 'DataView', ['new', 'ab'], null);
drive(G, 'Iterator', ['none', 'ab'], null);
drive(G, 'decodeURI decodeURIComponent', ['none', '"%E0%A0%80"'], ['none', 'uri']);
drive(G, 'unescape', ['none', '"%u0800"'], ['none', 'esc']);
drive(G, 'encodeURI encodeURIComponent escape', ['none', '"\\u0800"'], ['none', 'big']);
drive('TypedArray', '', ['none', ''], null);

// Helpers the metering transform calls, called by hand.
drive(G, '__concat', ['none', '"\\u0800ab",#'], ['none', 'big,#']);
drive(G, '__setconcat', ['none', 'o,"q","\\u0800"+#'], ['none', '{},"q",big']);
drive(G, '__setconcatL', ['none', '[],1000,yes'], ['none', '{},"q",function(){return big}']);
drive(G, '__tmpl', ['none', '["\\u0800",#]'], ['none', 'big5']);
drive(G, '__tmpltag', ['none', 'ag,["a"],["a"],[1]'], ['none', 'ag,["a"],["a"],bigA']);
drive(G, '__tmpltagm', ['none', '{q:ag},"q",["a"],["a"],[1]'], ['none', '{q:ag},"q",["a"],["a"],bigA']);
drive(G, '__arrspread', ['none', 'segs'], ['none', 'segsBig']);
drive(G, '__objspread', ['none', 'tgts'], ['none', 'tgtsBig']);
drive(G, '__objspreadmeter', ['none', 'o'], ['none', 'bigO']);
drive(G, '__gas', ['none', '"s",itN()'], ['none', '"s",bigA']);
drive(G, '__depth_enter __depth_exit', ['none', '0,0'], null);

drive(F, '', ['none', ''], null);
drive(F, 'apply call', ['ag', 'null,arr'], ['ag', 'null,bigA']);
drive(F, 'bind', ['f1', 'null,#'], ['bigF', 'null']);
drive(F, 'toString', ['f1', ''], ['named', '']);
drive(F, '[Symbol.hasInstance]', ['f1', 'o'], null);
drive(F, 'arguments', ['f1', ''], null, 'get ');
drive('arguments', 'callee', ['none', '#'], null);
drive('arguments', '[Symbol.iterator]', ['arr', ''], ['bigA', '']);
drive('error', 'stack', ['err', ''], null, 'get ');
drive('error', 'stack', ['err', '"x"'], null, 'set ');

drive('ArrayIterator.prototype', 'next', ['itE', ''], ['itA', '']);
drive('StringIterator.prototype', 'next', ['itS', ''], ['big[Symbol.iterator]()', '']);
drive('MapIterator.prototype', 'next', ['m.entries()', ''], ['itM', '']);
drive('SetIterator.prototype', 'next', ['st.entries()', ''], ['itT', '']);
drive('IteratorHelper.prototype', 'next', ['itH', ''], null);
drive('IteratorHelper.prototype', 'return', ['itN().take(1)', ''], null);
drive('WrapForValidIterator.prototype', 'next return', ['itW', ''], null);
drive(I, '[Symbol.iterator]', ['itA', ''], null);
drive(I, 'constructor [Symbol.toStringTag]', ['itA', ''], null, 'get ');
drive(I, 'constructor [Symbol.toStringTag]', ['{}', '#'], ['{}', 'big'], 'set ');
drive(I, 'reduce forEach some every find', ['itN()', 'yes'], null);
drive(I, 'map filter flatMap', ['itN()', 'f1'], null);
drive(I, 'take drop', ['itN()', '1'], null);
drive(I, 'toArray', ['itN()', ''], ['bigA.values()', '']);
drive(G + '.Iterator', 'from', ['none', '{next:yes}'], ['none', 'big']);

drive(S, 'anchor big blink bold fontcolor fontsize fixed italics link small strike sub sup', ['sm', '"\\""'], ['big', 'big']);
drive(S, 'at charAt charCodeAt codePointAt', ['sm', '2'], ['big', '#%20000']);
drive(S, 'concat', ['sm', '#'], ['big', 'big']);
drive(S, 'endsWith includes indexOf lastIndexOf startsWith', ['sm', '"b"'], ['big', '"b"']);
drive(S, 'isWellFormed toString valueOf toWellFormed trim trimStart trimEnd trimLeft trimRight toLowerCase toUpperCase', ['sm', ''], ['low', '']);
drive(S, 'padEnd padStart', ['sm', '12'], ['sm', '20000,"\\u0800"']);
drive(S, 'repeat', ['sm', '4'], ['sm', '6000']);
drive(S, 'replace replaceAll', ['sm', '"a",#'], ['big.slice(0,200)', '"\\u0800",big.slice(0,1000)']);
drive(S, 'slice substr substring', ['sm', '1'], ['big', '1']);
drive(S, 'split', ['sm', '""'], ['big', '""']);
drive(S, '[Symbol.iterator]', ['sm', ''], ['big', '']);
drive(G + '.String', 'fromCharCode fromCodePoint', ['none', '2048|#%1000'], ['none', ',2048'.repeat(200).slice(1)]);
drive(G + '.String', 'raw', ['none', '{raw:["\\u0800","b"]},#'], ['none', '{raw:big5}']);

drive(N, 'toExponential toFixed toPrecision', ['(#*1.123)', '20'], ['(#*1.1e20)', '100']);
drive(N, 'toString', ['(#*0.7)', ''], ['(5e-324*#)', '2']);
drive(N, 'valueOf', ['5', ''], null);
drive('Boolean.prototype', 'toString valueOf', ['true', ''], null);
drive('Symbol.prototype', 'valueOf toString [Symbol.toPrimitive]', ['sy', '""'], ['bigY', '""']);
drive('Symbol.prototype', 'description', ['sy', ''], ['bigY', ''], 'get ');
drive(G + '.Symbol', 'for', ['none', '#*0.7'], ['none', 'big+#']);
drive(G + '.Symbol', 'keyFor', ['none', 'sy'], null);
drive(G + '.Number', 'isFinite isInteger isNaN isSafeInteger', ['none', '#'], null);
drive(G + '.Math', 'floor ceil round abs min max sign trunc', ['none', '#*0.7'], null);

drive('TypedArray', '[Symbol.species]', ['Uint8Array', ''], null, 'get ');
drive('TypedArray', 'of', ['Uint8Array', '1'], null);
drive('TypedArray', 'from', ['Uint8Array', 'arr'], ['Uint8Array', 'bigA']);
drive(T, 'buffer byteLength byteOffset length [Symbol.toStringTag]', ['u', ''], null, 'get ');
drive(T, 'at copyWithin fill includes indexOf lastIndexOf', ['u', '0'], ['bigU', '0']);
drive(T, 'every find findIndex findLast findLastIndex forEach reduce reduceRight some', ['u', 'yes'], null);
drive(T, 'reverse sort toString toLocaleString', ['u', ''], ['bigU', '']);
drive(T, 'set', ['u', 'arr'], null);
drive(T, 'entries keys values', ['u', ''], null);
drive(T, 'filter map', ['u', 'yes'], ['bigU', 'yes']);
drive(T, 'slice toReversed toSorted subarray', ['u', ''], ['bigU', '']);
drive(T, 'with', ['u', '0,1'], ['bigU', '0,1']);
drive(T, 'join', ['u', '"\\u0800"'], ['bigU', '"\\u0800"']);
drive(G + '.ArrayBuffer', 'isView', ['none', 'u'], null);
for (const c of ['ArrayBuffer', 'Array', 'Map', 'Set']) drive(G + '.' + c, '[Symbol.species]', [c, ''], null, 'get ');
drive(B, 'byteLength maxByteLength resizable detached', ['ab', ''], null, 'get ');
drive(B, 'resize', ['rb', '#%64'], null);
drive(B, 'slice', ['ab', '0'], ['bigB', '0']);
drive(B, 'transfer transferToFixedLength', ['(new ArrayBuffer(8))', ''], ['(new ArrayBuffer(8))', '20000']);
drive(D, 'buffer byteLength byteOffset', ['dv', ''], null, 'get ');
drive(D, 'getInt8 getUint8 getInt16 getUint16 getInt32 getUint32 setInt8 setUint8 setInt16 setUint16 setInt32 setUint32', ['dv', '0,#'], null);

drive(O, 'hasOwn', ['none', 'o,"a"+#'], ['none', 'o,big+#']);
drive(O, 'is getPrototypeOf isExtensible isFrozen isSealed', ['none', 'o,#'], null);
drive(O, 'assign', ['none', '{},o'], ['none', '{},bigO']);
drive(O, 'getOwnPropertyDescriptor', ['none', 'o,"a"'], null);
drive(O, 'getOwnPropertyDescriptors getOwnPropertyNames getOwnPropertySymbols keys entries values', ['none', 'o'], ['none', 'bigO']);
drive(O, 'fromEntries', ['none', 'pa'], ['none', 'pairs']);
drive(O, 'groupBy', ['none', 'arr,f1'], ['none', 'bigA,f1']);
drive(O, 'preventExtensions seal freeze', ['none', '{a:1}'], ['none', 'half.slice()']);
drive(O, 'create', ['none', 'null'], ['none', '{}']);
drive(O, 'setPrototypeOf', ['none', '{},{}'], null);
drive(P, 'hasOwnProperty __lookupGetter__ __lookupSetter__ isPrototypeOf propertyIsEnumerable valueOf', ['5', '"a"'], ['o', 'big+#']);
drive(P, '__defineGetter__ __defineSetter__', ['{}', '"a",yes'], ['bigA.slice()', '0,yes']);
drive(P, 'toString', ['o', ''], ['tagged', '']);
drive(P, '__proto__', ['o', ''], null, 'get ');
drive(P, '__proto__', ['{}', '{}'], null, 'set ');
drive(G + '.Error', 'captureStackTrace', ['none', '{}'], null);
drive(G + '.Error', 'prepareStackTrace', ['none', 'err,arr'], null);
drive(G + '.Error.prototype', 'toString', ['err', ''], ['bigE', '']);
drive(G + '.JSON', 'isRawJSON', ['none', 'o'], null);
drive(G + '.JSON', 'stringify', ['none', '#'], ['none', 'low.slice(0,3000)']);
drive(G + '.JSON', 'parse', ['none', '"[1.5]"'], ['none', 'js']);
drive(G + '.JSON', 'rawJSON', ['none', '#'], ['none', '"\\""+low+"\\""']);

drive(G + '.Array', 'isArray', ['none', 'arr'], null);
drive(G + '.Array', 'from', ['none', '""'], ['none', 'bigA']);
drive(G + '.Array', 'of', ['none', ''], ['none', ',1'.repeat(200).slice(1)]);
drive(A, 'at includes indexOf lastIndexOf fill copyWithin', ['arr', '1'], ['bigA', '1']);
drive(A, 'find findIndex findLast findLastIndex forEach every some reduce reduceRight', ['arr', 'yes'], null);
drive(A, 'pop reverse shift sort', ['[3,2,1]', ''], ['bigA', '']);
drive(A, 'push unshift', ['[]', '1'], ['[]', ',1'.repeat(200).slice(1)]);
drive(A, 'concat slice splice toSpliced', ['arr', '0'], ['bigA', '0']);
drive(A, 'toReversed toSorted', ['arr', ''], ['bigA', '']);
drive(A, 'with', ['arr', '0,1'], ['bigA', '0,1']);
drive(A, 'join', ['arr', '"\\u0800"'], ['bigA', '"\\u0800"']);
drive(A, 'filter map flatMap', ['arr', 'yes'], ['bigA', 'yes']);
drive(A, 'flat', ['arr', ''], ['[bigA,bigA]', '']);
drive(A, 'keys entries', ['arr', ''], ['bigA', '']);
drive(M, 'get has delete', ['m', '#'], null);
drive(M, 'forEach', ['m', 'yes'], null);
drive(M, 'size', ['m', ''], null, 'get ');
drive(M, 'set', ['m', '#*0.7,#'], ['(new Map())', '1,1']);
drive(M, 'clear', ['m', ''], ['(new Map())', '']);
drive(M, 'entries keys values', ['m', ''], ['bigM', '']);
drive(G + '.Map', 'groupBy', ['none', 'arr,f1'], ['none', 'bigA,yes']);
drive(E, 'has delete', ['st', '#'], null);
drive(E, 'forEach', ['st', 'yes'], null);
drive(E, 'size', ['st', ''], null, 'get ');
drive(E, 'add', ['st', '#*0.7'], ['(new Set())', '1']);
drive(E, 'clear', ['st', ''], ['(new Set())', '']);
drive(E, 'entries values', ['st', ''], ['bigS', '']);
drive(E, 'union intersection difference symmetricDifference isSubsetOf isSupersetOf isDisjointFrom', ['st', 'st'], ['bigS', 'bigS']);
drive(G + '.WeakMap.prototype', 'delete get has', ['wm', 'key'], null);
drive(G + '.WeakMap.prototype', 'set', ['wm', '{},#'], ['(new WeakMap())', 'key,1']);
drive(G + '.WeakSet.prototype', 'delete has', ['ws', 'key'], null);
drive(G + '.WeakSet.prototype', 'add', ['ws', '{}'], ['(new WeakSet())', 'key']);
drive(G + '.Array', 'fromAsync', ['none', 'arr'], null);

drive(X, 'getBlockHeight getBlockTimestamp getBlockHash getSourceAddress getContractAddress getInputParams getInputParamCount ' +
    'getCallDepth getCrossHops isLogFull getLogCount', ['none', ''], null);
drive(X, 'getInputParam getPollResult isPayableAddress getTokenInfo revert log', ['none', '"p"'], null);
drive(X, 'getBalance', ['none', '"a","b"'], null);
drive(X, 'require', ['none', 'true,"x"'], null);
drive(X + '.state', 'get', ['none', '"v"'], ['none', '"big"']);
drive(X + '.state', 'has delete', ['none', '"v"'], null);
drive(X + '.state', 'set', ['none', '"w",#'], ['none', '"w",big']);
drive(X + '.oracle', 'getPrice getPriceAtRound getSnapshotAge', ['none', '"BTC",1'], null);
drive(X + '.crossChain', 'getAttestation isSettled getCallResult', ['none', '"a","b"'], null);
drive(X + '.attestation', 'request getResponse', ['none', '"a","b"'], null);
drive(X + '.contract', 'getStake getTotalStaked getStakers slash', ['none', '"a","b"'], null);
drive(X + '.emit', 'send destroy issue mint order dispenser dividend airdrop callback file list coinpay sweep link broadcast ' +
    'message vote execute crossExecute', ['none', '{}'], null);
drive(X + '.math', 'add subtract multiply divide mod compare gt gte lt lte eq min max pow', ['none', '"1.5","7"'], ['none', '"1".repeat(60),"3"']);
drive(X + '.math', 'abs isZero sqrt log log2 log10', ['none', '"7"'], null);

module.exports = { EXERCISES, setupFor };
