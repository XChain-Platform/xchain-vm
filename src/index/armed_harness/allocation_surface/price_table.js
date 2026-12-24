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
 * for the host-call result charge. k is then the worst case that rule charges for.
 *
 * Prices: one gas pays for one eight-byte word. A retained object also costs its
 * holder at least one slot (1 gas).
 ********************************************************************/
// @ts-nocheck
'use strict';

const none = (paths, extra) => paths.map((p) => [p, { class: 'none', ...extra }]);
// Returns nothing new, but calls back once an element: a callback that pays nothing pays a gas a step.
const WALK = { gas: 0, unit: 'walk', held: true };
// Returns nothing new, but its work grows with its input (work_meter.js).
const works = (unit, paths) => none(paths, { gas: 0, unit });
const fixed = (gas, paths, extra) => paths.map((p) => [p, { class: 'const', gas, ...extra }]);
const linear = (k, unit, gas, paths, extra) => paths.map((p) => [p, { class: 'linear', k, unit, gas, ...extra }]);
const paidBy = (by, k, paths) => paths.map((p) => [p, { class: 'linear', k, by }]);
const on = (holder, names, prefix) => names.split(' ').map((n) => (prefix || '') + holder + (n[0] === '[' ? n : '.' + n));

const S = 'String.prototype', A = 'globalThis.Array.prototype', T = 'TypedArray.prototype', O = 'globalThis.Object';
const P = 'proto(Function.prototype)', F = 'Function.prototype', I = 'Iterator.prototype', B = 'globalThis.ArrayBuffer.prototype';
const M = 'globalThis.Map.prototype', E = 'globalThis.Set.prototype', G = 'globalThis';
const TYPED = 'Uint8Array Int8Array Uint16Array Int16Array Uint32Array Int32Array Uint8ClampedArray';
// A fresh array, with the seventeen-slot store its first push makes.
const ARRAY = 5;
const VIEWS = 'Int8 Uint8 Int16 Uint16 Int32 Uint32'.split(' ');

// Constructors and global functions.
const GLOBALS = [
    ...none([F, 'TypedArray', G + '.Number', G + '.Boolean', G + '.DataView', G + '.Iterator',
        ...on(G, 'parseFloat parseInt isFinite isNaN')]),
    ...fixed(1, [G + '.Symbol'], { ctor: true }),
    ...fixed(2, [O], { ctor: true }),
    ...linear(1, 'text', 1, [G + '.String'], { ctor: true }),
    ...paidBy('allocation', 1, [G + '.Array', ...on(G, TYPED), ...on(G, 'ArrayBuffer Map Set WeakMap WeakSet')]),
    ...paidBy('allocation', 1, on(G, 'Error AggregateError EvalError RangeError ReferenceError SyntaxError TypeError URIError')),
    ...paidBy('legacy', 1, on(G, 'decodeURI decodeURIComponent unescape')),
    ...linear(9, 'argument', 1, on(G, 'encodeURI encodeURIComponent')),
    ...linear(6, 'argument', 1, [G + '.escape']),
];

const FUNCTIONS = [
    ...none(['get ' + F + '.arguments', ...on(F, 'apply call [Symbol.hasInstance]'), 'arguments.callee']),
    // The bound function keeps its name as a plain string, made once here and paid by
    // the unit, so reading .name never builds it again.
    ...linear(8, 'bound', 5, [F + '.bind'], { post: 'boundName' }),
    ...fixed(3, [F + '.toString'], { source: true }),
    ...fixed(1, ['arguments[Symbol.iterator]']),
    ...none(['get error.stack', 'set error.stack']),
];

const ITERATORS = [
    ...fixed(1, on('ArrayIterator.prototype', 'next'), { post: 'pair' }),
    ...fixed(1, on('StringIterator.prototype', 'next')),
    ...fixed(1, [...on('MapIterator.prototype', 'next'), ...on('SetIterator.prototype', 'next')], { post: 'pair' }),
    ...paidBy('allocation', 1, on('IteratorHelper.prototype', 'next')),
    ...fixed(1, ['IteratorHelper.prototype.return', ...on('WrapForValidIterator.prototype', 'next return')], { held: true }),
    ...none(['get ' + I + '.constructor', 'get ' + I + '[Symbol.toStringTag]', I + '[Symbol.iterator]',
        ...on(I, 'reduce forEach some every find')]),
    ...fixed(2, ['set ' + I + '.constructor', 'set ' + I + '[Symbol.toStringTag]']),
    ...fixed(8, on(I, 'map filter take drop flatMap'), { held: true }),
    ...paidBy('allocation', 1, [I + '.toArray']),
    ...fixed(4, [G + '.Iterator.from'], { held: true }),
];

const STRINGS = [
    ...none(on(S, 'at charAt charCodeAt codePointAt isWellFormed toString valueOf')),
    ...works('find', [S + '.indexOf']), ...works('findPart', [S + '.includes']), ...works('findBack', [S + '.lastIndexOf']),
    ...works('findEnd', on(S, 'startsWith endsWith')),
    // Only these four read an argument; the other nine ignore it.
    ...linear(1, 'html', 5, on(S, 'anchor fontcolor fontsize link')),
    ...linear(1, 'receiver', 5, on(S, 'big blink bold fixed italics small strike sub sup')),
    ...paidBy('allocation', 1, on(S, 'concat replace replaceAll split')),
    ...paidBy('legacy', 1, on(S, 'padEnd padStart repeat slice substr substring trim trimStart trimLeft trimEnd trimRight toWellFormed')),
    ...linear(3, 'receiver', 1, on(S, 'toLowerCase toUpperCase')),
    ...fixed(1, [S + '[Symbol.iterator]'], { unit: 'self' }),
    ...linear(1, 'count', 1, [G + '.String.fromCharCode']),
    ...linear(2, 'count', 1, [G + '.String.fromCodePoint']),
    ...paidBy('allocation', 1, [G + '.String.raw']),
];

const PRIMITIVES = [
    ...fixed(5, on('Number.prototype', 'toExponential toFixed toPrecision')),
    ...linear(1, 'radix', 1, ['Number.prototype.toString']),
    ...none(['Number.prototype.valueOf', ...on('Boolean.prototype', 'toString valueOf'), 'Symbol.prototype.valueOf',
        'get Symbol.prototype.description', 'Symbol.prototype[Symbol.toPrimitive]', G + '.Symbol.keyFor',
        ...on(G + '.Number', 'isFinite isInteger isNaN isSafeInteger'),
        ...on(G + '.Math', 'floor ceil round abs min max sign trunc')]),
    ...linear(1, 'symbol', 1, ['Symbol.prototype.toString']),
    ...linear(1, 'argument', 8, [G + '.Symbol.for']),
];

const TYPED_ARRAYS = [
    ...none(['get TypedArray[Symbol.species]', ...on(T, 'buffer byteLength byteOffset length [Symbol.toStringTag]', 'get '),
        ...on(T, 'at copyWithin fill includes indexOf lastIndexOf reverse sort toLocaleString')]),
    ...fixed(4, [T + '.set']),
    ...none(on(T, 'every find findIndex findLast findLastIndex forEach reduce reduceRight some'), WALK),
    ...fixed(1, on(T, 'entries keys values')),
    ...linear(1, 'guestView', 8, ['TypedArray.of'], { held: true }),
    ...linear(1, 'items', 8, ['TypedArray.from'], { held: true }),
    ...linear(1, 'guestBytes', 8, on(T, 'filter map'), { held: true }),
    ...linear(1, 'guestBytes', 8, [T + '.slice']),
    ...linear(1, 'bytes', 8, on(T, 'toReversed toSorted with')),
    ...fixed(8, [T + '.subarray'], { k: 1, unit: 'species' }),
    ...paidBy('allocation', 1, on(T, 'join toString')),
    ...none([G + '.ArrayBuffer.isView', 'get ' + G + '.ArrayBuffer[Symbol.species]',
        ...on(B, 'byteLength maxByteLength resizable detached', 'get '), B + '.resize']),
    ...linear(1, 'guestBuffer', 8, on(B, 'slice')),
    ...fixed(8, on(B, 'transfer transferToFixedLength')),
    ...none([...on(G + '.DataView.prototype', 'buffer byteLength byteOffset', 'get '),
        ...VIEWS.map((v) => G + '.DataView.prototype.get' + v), ...VIEWS.map((v) => G + '.DataView.prototype.set' + v)]),
];

const OBJECTS = [
    ...none([...on(O, 'hasOwn getPrototypeOf isExtensible'),
        ...on(P, 'hasOwnProperty __lookupGetter__ __lookupSetter__ isPrototypeOf propertyIsEnumerable'), 'get ' + P + '.__proto__']),
    ...works('same', [O + '.is']),
    ...paidBy('allocation', 1, [O + '.assign']),
    ...fixed(2, on(O, 'getOwnPropertyDescriptor'), { post: 'argumentsOf' }),
    ...fixed(2, on(O, 'getOwnPropertyDescriptors'), { post: 'argumentsIn' }),
    ...fixed(ARRAY, on(O, 'getOwnPropertyNames getOwnPropertySymbols keys entries values')),
    ...fixed(16, on(O, 'fromEntries')),
    ...fixed(6, on(O, 'groupBy'), { held: true }),
    ...linear(1, 'ownKeys', 8, on(O, 'preventExtensions seal freeze')),
    ...fixed(8, [O + '.create'], { unit: 'link' }),
    ...fixed(8, [O + '.setPrototypeOf'], { unit: 'move' }),
    ...fixed(8, ['set ' + P + '.__proto__'], { unit: 'moveSelf' }),
    ...linear(8, 'accessor', 8, on(P, '__defineGetter__ __defineSetter__')),
    ...linear(1, 'tag', 2, [P + '.toString'], { post: 'tag' }),
    ...fixed(1, [P + '.valueOf']),
    ...fixed(8, [G + '.Error.captureStackTrace']),
    ...none([G + '.Error.prepareStackTrace', G + '.JSON.isRawJSON']),
    ...linear(1, 'errorText', 2, [G + '.Error.prototype.toString'], { post: 'errorText' }),
    ...paidBy('allocation', 6, [G + '.JSON.stringify']),
    ...paidBy('allocation', 1, [G + '.JSON.parse']),
    ...linear(1, 'argument', 4, [G + '.JSON.rawJSON']),
];

const COLLECTIONS = [
    ...none([G + '.Array.isArray', 'get ' + G + '.Array[Symbol.species]', 'get ' + G + '.Map[Symbol.species]', 'get ' + G + '.Set[Symbol.species]',
        ...on(A, 'at copyWithin fill pop reverse shift sort forEach every some reduce reduceRight'),
        'get ' + M + '.size', ...on(E, 'isSubsetOf isSupersetOf isDisjointFrom'),
        'get ' + E + '.size', ...on(G + '.WeakMap.prototype', 'delete get has'), ...on(G + '.WeakSet.prototype', 'delete has')]),
    ...works('findItem', on(A, 'includes indexOf lastIndexOf')),
    ...works('lookupMap', on(M, 'get has delete')), ...works('lookupSet', on(E, 'has delete')),
    ...none([M + '.forEach'], { gas: 0, unit: 'entriesMap', held: true }), ...none([E + '.forEach'], { gas: 0, unit: 'entriesSet', held: true }),
    ...none(on(A, 'find findIndex findLast findLastIndex'), WALK),
    ...paidBy('allocation', 1, [G + '.Array.from', G + '.Array.of',
        ...on(A, 'push unshift join filter flat flatMap map'), M + '.set', E + '.add',
        G + '.WeakMap.prototype.set', G + '.WeakSet.prototype.add']),
    ...fixed(ARRAY, on(A, 'concat slice splice toReversed toSorted toSpliced with')),
    ...fixed(1, on(A, 'keys entries')),
    ...fixed(6, [M + '.clear', E + '.clear']),
    ...fixed(6, [G + '.Map.groupBy', ...on(E, 'union intersection difference symmetricDifference')], { held: true }),
    ...fixed(1, [...on(M, 'entries keys values'), ...on(E, 'entries values')]),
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

module.exports = { PRICE_TABLE, TYPED };
