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
 * XChain VM: allocation price of every function a contract can reach
 *
 * One entry per function, keyed by the path a walk of the live sandbox global
 * reaches it at (test/determinism/allocation_meter/helpers/surface_walk.js). A test
 * walks the armed isolate and fails on any function without an entry, so a
 * builtin a new engine version adds cannot be reachable and unpriced.
 *
 *   none     returns nothing new: a primitive number or boolean, an existing
 *            value, or a string or number its caller's slot already covers
 *   const    returns a value bounded by a small constant; gas covers it
 *   linear   returns up to k times the unit; charged gas + k * unit
 *   refused  throws under the gate
 *
 * An entry with a unit or a gas and no `by` is charged by the one shared
 * wrapper (wrapper.js) before the native runs. `by` names the rule that
 * already charges the function inside its own wrapper: 'legacy' for the harness
 * length meters, 'allocation' for the allocation meter's result sizing, 'host'
 * for the host-call result charge, 'syntax' for the helpers the metering
 * transform calls. k is then the worst case that rule charges for.
 *
 * Prices: a retained object always costs its holder at least one slot (8 gas),
 * so a result of b bytes needs about b / 4 - 8 gas more to keep retained heap
 * under four bytes per gas.
 ********************************************************************/
// @ts-nocheck
'use strict';

const none = (paths, extra) => paths.map((p) => [p, { class: 'none', ...extra }]);
// Returns nothing new, but calls back once an element: a callback that pays nothing pays a gas a step.
const WALK = { gas: 0, unit: 'walk', held: true };
const fixed = (gas, paths, extra) => paths.map((p) => [p, { class: 'const', gas, ...extra }]);
const linear = (k, unit, gas, paths, extra) => paths.map((p) => [p, { class: 'linear', k, unit, gas, ...extra }]);
const paidBy = (by, k, paths) => paths.map((p) => [p, { class: 'linear', k, by }]);
const on = (holder, names, prefix) => names.split(' ').map((n) => (prefix || '') + holder + (n[0] === '[' ? n : '.' + n));

const S = 'String.prototype', A = 'globalThis.Array.prototype', T = 'TypedArray.prototype', O = 'globalThis.Object';
const P = 'proto(Function.prototype)', F = 'Function.prototype', I = 'Iterator.prototype', B = 'globalThis.ArrayBuffer.prototype';
const M = 'globalThis.Map.prototype', E = 'globalThis.Set.prototype', G = 'globalThis';
const TYPED = 'Uint8Array Int8Array Uint16Array Int16Array Uint32Array Int32Array Uint8ClampedArray';
// A fresh array, with the seventeen-slot store its first push makes.
const ARRAY = 40;
const VIEWS = 'Int8 Uint8 Int16 Uint16 Int32 Uint32'.split(' ');

// Constructors and global functions.
const GLOBALS = [
    ...none([F, 'TypedArray', G + '.Number', G + '.Boolean', G + '.DataView', G + '.Iterator',
        ...on(G, 'parseFloat parseInt isFinite isNaN')]),
    ...fixed(8, [G + '.Symbol'], { ctor: true }),
    ...fixed(16, [O], { ctor: true }),
    ...linear(1, 'text', 8, [G + '.String'], { ctor: true }),
    ...paidBy('allocation', 1, [G + '.Array', ...on(G, TYPED), ...on(G, 'ArrayBuffer Map Set WeakMap WeakSet')]),
    ...paidBy('allocation', 1, on(G, 'Error AggregateError EvalError RangeError ReferenceError SyntaxError TypeError URIError')),
    ...paidBy('legacy', 1, on(G, 'decodeURI decodeURIComponent unescape')),
    ...linear(9, 'argument', 8, on(G, 'encodeURI encodeURIComponent')),
    ...linear(6, 'argument', 8, [G + '.escape']),
    ...paidBy('syntax', 1, on(G, '__concat __setconcat __setconcatL __tmpltag __tmpltagm __tmpl __arrspread __objspread')),
    ...none(on(G, '__objspreadmeter __gas __depth_enter __depth_exit')),
];

const FUNCTIONS = [
    ...none(['get ' + F + '.arguments', ...on(F, 'apply call [Symbol.hasInstance]'), 'arguments.callee']),
    // The bound function keeps its name as a plain string, made once here and paid by
    // the unit, so reading .name never builds it again.
    ...linear(8, 'bound', 40, [F + '.bind'], { post: 'boundName' }),
    ...fixed(24, [F + '.toString'], { source: true }),
    ...fixed(8, ['arguments[Symbol.iterator]']),
    ...none(['get error.stack', 'set error.stack']),
];

const ITERATORS = [
    ...fixed(8, on('ArrayIterator.prototype', 'next'), { post: 'pair' }),
    ...fixed(8, on('StringIterator.prototype', 'next')),
    ...fixed(8, [...on('MapIterator.prototype', 'next'), ...on('SetIterator.prototype', 'next')], { post: 'pair' }),
    ...paidBy('allocation', 1, on('IteratorHelper.prototype', 'next')),
    ...fixed(8, ['IteratorHelper.prototype.return', ...on('WrapForValidIterator.prototype', 'next return')], { held: true }),
    ...none(['get ' + I + '.constructor', 'get ' + I + '[Symbol.toStringTag]', I + '[Symbol.iterator]',
        ...on(I, 'reduce forEach some every find')]),
    ...fixed(16, ['set ' + I + '.constructor', 'set ' + I + '[Symbol.toStringTag]']),
    ...fixed(64, on(I, 'map filter take drop flatMap'), { held: true }),
    ...paidBy('allocation', 1, [I + '.toArray']),
    ...fixed(32, [G + '.Iterator.from'], { held: true }),
];

const STRINGS = [
    ...none(on(S, 'at charAt charCodeAt codePointAt endsWith includes indexOf isWellFormed lastIndexOf startsWith toString valueOf')),
    // Only these four read an argument; the other nine ignore it.
    ...linear(1, 'html', 40, on(S, 'anchor fontcolor fontsize link')),
    ...linear(1, 'receiver', 40, on(S, 'big blink bold fixed italics small strike sub sup')),
    ...paidBy('allocation', 1, on(S, 'concat replace replaceAll split')),
    ...paidBy('legacy', 1, on(S, 'padEnd padStart repeat slice substr substring trim trimStart trimLeft trimEnd trimRight toWellFormed')),
    ...linear(3, 'receiver', 8, on(S, 'toLowerCase toUpperCase')),
    ...fixed(8, [S + '[Symbol.iterator]'], { unit: 'self' }),
    ...linear(1, 'count', 8, [G + '.String.fromCharCode']),
    ...linear(2, 'count', 8, [G + '.String.fromCodePoint']),
    ...paidBy('allocation', 1, [G + '.String.raw']),
];

const PRIMITIVES = [
    ...fixed(40, on('Number.prototype', 'toExponential toFixed toPrecision')),
    ...linear(1, 'radix', 8, ['Number.prototype.toString']),
    ...none(['Number.prototype.valueOf', ...on('Boolean.prototype', 'toString valueOf'), 'Symbol.prototype.valueOf',
        'get Symbol.prototype.description', 'Symbol.prototype[Symbol.toPrimitive]', G + '.Symbol.keyFor',
        ...on(G + '.Number', 'isFinite isInteger isNaN isSafeInteger'),
        ...on(G + '.Math', 'floor ceil round abs min max sign trunc')]),
    ...linear(1, 'symbol', 8, ['Symbol.prototype.toString']),
    ...linear(1, 'argument', 64, [G + '.Symbol.for']),
];

const TYPED_ARRAYS = [
    ...none(['get TypedArray[Symbol.species]', ...on(T, 'buffer byteLength byteOffset length [Symbol.toStringTag]', 'get '),
        ...on(T, 'at copyWithin fill includes indexOf lastIndexOf reverse set sort toLocaleString')]),
    ...none(on(T, 'every find findIndex findLast findLastIndex forEach reduce reduceRight some'), WALK),
    ...fixed(8, on(T, 'entries keys values')),
    ...fixed(64, ['TypedArray.of'], { held: true }),
    ...linear(1, 'items', 64, ['TypedArray.from'], { held: true }),
    ...linear(1, 'bytes', 64, on(T, 'filter map'), { held: true }),
    ...linear(1, 'bytes', 64, on(T, 'slice toReversed toSorted with')),
    ...fixed(64, [T + '.subarray']),
    ...paidBy('allocation', 1, on(T, 'join toString')),
    ...none([G + '.ArrayBuffer.isView', 'get ' + G + '.ArrayBuffer[Symbol.species]',
        ...on(B, 'byteLength maxByteLength resizable detached', 'get '), B + '.resize']),
    ...linear(1, 'buffer', 64, on(B, 'slice')),
    ...fixed(64, on(B, 'transfer transferToFixedLength')),
    ...none([...on(G + '.DataView.prototype', 'buffer byteLength byteOffset', 'get '),
        ...VIEWS.map((v) => G + '.DataView.prototype.get' + v), ...VIEWS.map((v) => G + '.DataView.prototype.set' + v)]),
];

const OBJECTS = [
    ...none([...on(O, 'hasOwn is getPrototypeOf isExtensible'),
        ...on(P, 'hasOwnProperty __lookupGetter__ __lookupSetter__ isPrototypeOf propertyIsEnumerable'), 'get ' + P + '.__proto__']),
    ...paidBy('allocation', 1, [O + '.assign']),
    ...fixed(16, on(O, 'getOwnPropertyDescriptor'), { post: 'argumentsOf' }),
    ...fixed(16, on(O, 'getOwnPropertyDescriptors'), { post: 'argumentsIn' }),
    ...fixed(ARRAY, on(O, 'getOwnPropertyNames getOwnPropertySymbols keys entries values')),
    ...fixed(16, on(O, 'fromEntries')),
    ...fixed(48, on(O, 'groupBy'), { held: true }),
    ...linear(1, 'ownKeys', 64, on(O, 'preventExtensions seal freeze')),
    ...fixed(64, [O + '.create', O + '.setPrototypeOf', 'set ' + P + '.__proto__']),
    ...linear(8, 'accessor', 64, on(P, '__defineGetter__ __defineSetter__')),
    ...linear(1, 'tag', 16, [P + '.toString'], { post: 'tag' }),
    ...fixed(8, [P + '.valueOf']),
    ...fixed(64, [G + '.Error.captureStackTrace']),
    ...none([G + '.Error.prepareStackTrace', G + '.JSON.isRawJSON']),
    ...linear(1, 'errorText', 16, [G + '.Error.prototype.toString'], { post: 'errorText' }),
    ...paidBy('allocation', 6, [G + '.JSON.stringify']),
    ...paidBy('allocation', 1, [G + '.JSON.parse']),
    ...linear(1, 'argument', 32, [G + '.JSON.rawJSON']),
];

const COLLECTIONS = [
    ...none([G + '.Array.isArray', 'get ' + G + '.Array[Symbol.species]', 'get ' + G + '.Map[Symbol.species]', 'get ' + G + '.Set[Symbol.species]',
        ...on(A, 'at copyWithin fill lastIndexOf pop reverse shift sort includes indexOf forEach every some reduce reduceRight'),
        ...on(M, 'get has delete forEach'), 'get ' + M + '.size', ...on(E, 'has delete forEach isSubsetOf isSupersetOf isDisjointFrom'),
        'get ' + E + '.size', ...on(G + '.WeakMap.prototype', 'delete get has'), ...on(G + '.WeakSet.prototype', 'delete has')]),
    ...none(on(A, 'find findIndex findLast findLastIndex'), WALK),
    ...paidBy('allocation', 1, [G + '.Array.from', G + '.Array.of',
        ...on(A, 'push unshift join filter flat flatMap map'), M + '.set', E + '.add',
        G + '.WeakMap.prototype.set', G + '.WeakSet.prototype.add']),
    ...fixed(ARRAY, on(A, 'concat slice splice toReversed toSorted toSpliced with')),
    ...fixed(8, on(A, 'keys entries')),
    ...fixed(48, [M + '.clear', E + '.clear']),
    ...fixed(48, [G + '.Map.groupBy', ...on(E, 'union intersection difference symmetricDifference')], { held: true }),
    ...fixed(8, [...on(M, 'entries keys values'), ...on(E, 'entries values')]),
    [G + '.Array.fromAsync', { class: 'refused' }],
];

const STATE = 'get has set delete', EMIT = 'send destroy issue mint order dispenser dividend airdrop callback file list ' +
    'coinpay sweep link broadcast message vote execute crossExecute';
const X = G + '.xchain';
const HOST = paidBy('host', 1, [
    ...on(X, 'getBlockHeight getBlockTimestamp getBlockHash getSourceAddress getContractAddress getInputParams getInputParam ' +
        'getInputParamCount getCallDepth isPayableAddress getCrossHops getBalance getTokenInfo getPollResult revert require ' +
        'log isLogFull getLogCount'),
    ...on(X + '.state', STATE), ...on(X + '.oracle', 'getPrice getPriceAtRound getSnapshotAge'),
    ...on(X + '.crossChain', 'getAttestation isSettled getCallResult'), ...on(X + '.attestation', 'request getResponse'),
    ...on(X + '.contract', 'getStake getTotalStaked getStakers slash'), ...on(X + '.emit', EMIT),
    ...on(X + '.math', 'add subtract multiply divide mod compare gt gte lt lte eq min max abs isZero sqrt pow log log2 log10'),
]);

// Refused under the gate: no contract in the corpus calls them, and the frozen and sealed
// tests walk every character of a String object for no gas.
const DENIED = [O + '.isFrozen', O + '.isSealed'].map((p) => [p, { class: 'refused', deny: true }]);

const PRICES = [...DENIED, ...GLOBALS, ...FUNCTIONS, ...ITERATORS, ...STRINGS, ...PRIMITIVES, ...TYPED_ARRAYS, ...OBJECTS, ...COLLECTIONS, ...HOST];
const PRICE_TABLE = new Map(PRICES);
if (PRICE_TABLE.size !== PRICES.length) throw new Error('xchain-vm: an allocation price is listed twice');

module.exports = { PRICE_TABLE };
