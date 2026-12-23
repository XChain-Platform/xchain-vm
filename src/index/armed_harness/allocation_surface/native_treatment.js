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
 * XChain VM: how each built-in a contract can reach is kept from outgrowing its gas
 *
 * One row for every function in the price table (price_table.js), checked against the
 * live sandbox by test/determinism/allocation_meter/native_treatment.test.js, which
 * fails on a reachable function without a row. The same test runs each row with
 * objects a contract made and records every native that receives one, so a row that says
 * a native never gets such an object is held to it.
 *
 *   list    reads the contract's value once into a list or string the harness owns, each
 *           part paid as it is kept, and gives the native only that
 *   build   makes the result in harness code, each slot and gap paid before it is stored
 *   refuse  throws a fixed error, for the function or for the shape its note names
 *   place   changes the contract's own object in place; what it can add is paid first
 *           from the arguments or from a size no contract code can answer
 *   slot    sizes its result from an internal slot (a view, a buffer, a collection), which
 *           a contract cannot answer for
 *   small   makes at most a fixed amount, stated in the note, which its gas covers
 *   none    makes nothing
 *
 * Every row keeps one order: each conversion, getter, iterator step and callback runs
 * first, then the data is measured, then paid for, then built from. Where the language
 * puts contract code in the middle, the data is measured again after it, or each part is
 * paid as it is taken. test/determinism/allocation_meter/growth_hooks.test.js runs every
 * row on data that grows and shrinks at each such moment.
 ********************************************************************/
// @ts-nocheck
'use strict';

const rows = (how, note, paths) => paths.map((p) => [p, { how, note }]);
const on = (holder, names, prefix) => names.split(' ').map((n) => (prefix || '') + holder + (n[0] === '[' ? n : '.' + n));

const G = 'globalThis', O = G + '.Object', A = G + '.Array.prototype', T = 'TypedArray.prototype', S = 'String.prototype';
const P = 'proto(Function.prototype)', F = 'Function.prototype', I = 'Iterator.prototype', B = G + '.ArrayBuffer.prototype';
const M = G + '.Map.prototype', E = G + '.Set.prototype', D = G + '.DataView.prototype', X = G + '.xchain';
const VIEWS = 'Uint8Array Int8Array Uint16Array Int16Array Uint32Array Int32Array Uint8ClampedArray';
const WIDTHS = 'Int8 Uint8 Int16 Uint16 Int32 Uint32'.split(' ');

const BUILT = [
    ...rows('build', 'one read per key, the element gap paid by the highest index so far', on(O, 'assign fromEntries getOwnPropertyDescriptors')),
    ...rows('build', 'the key list is paid as it is counted, virtual keys before it exists', on(O, 'keys values entries getOwnPropertyNames getOwnPropertySymbols')),
    ...rows('build', 'a slot per item, and an array, an entry and a gap per group', [O + '.groupBy', G + '.Map.groupBy']),
    ...rows('build', 'a slot per element, from one read of the length', on(A, 'concat slice splice map filter flat flatMap toReversed toSorted toSpliced with')),
    ...rows('build', 'a slot per item before it is stored', [G + '.Array.from', G + '.Array.of', I + '.toArray']),
    ...rows('build', 'filled through the insert method, which pays for each entry', on(G, 'Map Set WeakMap WeakSet')),
    ...rows('build', 'syntax helper; each part is paid as it is copied', on(G, '__concat __setconcat __setconcatL __tmpltag __tmpltagm __tmpl __arrspread __objspread')),
    ...rows('build', 'one string node pair per part, then its length', [G + '.String.raw']),
];

const LISTED = [
    ...rows('list', 'every value is copied by index; the native writes from that copy', [G + '.JSON.stringify']),
    ...rows('list', 'the text is one string; the reviver walk is harness code', [G + '.JSON.parse']),
    ...rows('list', 'elements converted once into a private list of strings', [A + '.join']),
    ...rows('list', 'any source but a buffer or a view becomes a plain list', [...on(G, VIEWS), 'TypedArray.from']),
    ...rows('list', 'the errors become a list the harness iterates', [G + '.AggregateError']),
    ...rows('list', 'receiver, pattern and replacement become strings; a hook is called once; a RegExp claim is refused', on(S, 'replace replaceAll split')),
    ...rows('list', 'the receiver and each argument become strings', on(S, 'concat padEnd padStart repeat slice substr substring trim trimStart trimLeft trimEnd trimRight ' +
        'toWellFormed toLowerCase toUpperCase anchor fontcolor fontsize link big blink bold fixed italics small strike sub sup [Symbol.iterator]')),
    ...rows('list', 'the argument becomes one string', on(G, 'decodeURI decodeURIComponent unescape encodeURI encodeURIComponent escape String Symbol.for JSON.rawJSON')),
    ...rows('list', 'arguments cross as JSON text; the result is charged by its length', [
        ...on(X, 'getBlockHeight getBlockTimestamp getBlockHash getSourceAddress getContractAddress getInputParams getInputParam getInputParamCount ' +
            'getCallDepth isPayableAddress getCrossHops getBalance getTokenInfo getPollResult revert require log isLogFull getLogCount'),
        ...on(X + '.state', 'get has set delete'), ...on(X + '.oracle', 'getPrice getPriceAtRound getSnapshotAge'),
        ...on(X + '.crossChain', 'getAttestation isSettled getCallResult'), ...on(X + '.attestation', 'request getResponse'),
        ...on(X + '.contract', 'getStake getTotalStaked getStakers slash'),
        ...on(X + '.emit', 'send destroy issue mint order dispenser dividend airdrop callback file list coinpay sweep link broadcast message vote execute crossExecute'),
        ...on(X + '.math', 'add subtract multiply divide mod compare gt gte lt lte eq min max abs isZero sqrt pow log log2 log10')]),
];

const IN_PLACE = [
    ...rows('place', 'on an array the arguments are the growth; any other object is changed by harness code', on(A, 'push unshift')),
    ...rows('place', 'within the length, which is paid; any other object is changed by harness code', on(A, 'fill sort reverse copyWithin shift')),
    ...rows('place', 'one slot table, paid per call', [M + '.set', E + '.add', G + '.WeakMap.prototype.set', G + '.WeakSet.prototype.add']),
    ...rows('place', 'moves the elements already held into a dictionary, paid by their count', on(P, '__defineGetter__ __defineSetter__')),
    ...rows('place', 'marks each own key, paid by their count', on(O, 'preventExtensions seal freeze')),
];

const SLOTS = [
    ...rows('slot', 'a Set whose size, has and keys are the built-in ones; any other set-like is read once into a record that pays per key',
        on(E, 'union intersection difference symmetricDifference')),
    ...rows('slot', 'the byte length, and a work slot per element where contract code runs', on(T, 'filter map slice toReversed toSorted with sort')),
    ...rows('slot', 'the widest print of each element and the separators, before the join', on(T, 'join toString')),
    ...rows('slot', 'the length argument is converted once, or the byte length', [G + '.ArrayBuffer', ...on(B, 'slice transfer transferToFixedLength')]),
];

const SMALL = [
    ...rows('refuse', 'not available', [O + '.isFrozen', O + '.isSealed', G + '.Array.fromAsync']),
    ...rows('slot', 'a length is paid a slot for each element before the array is made; items are the arguments', [G + '.Array']),
    ...rows('small', 'one wrapper or empty object', [O, G + '.Symbol', O + '.create', O + '.setPrototypeOf', 'set ' + P + '.__proto__', P + '.valueOf']),
    ...rows('small', 'one error; its message is one string the contract holds', on(G, 'Error EvalError RangeError ReferenceError SyntaxError TypeError URIError Error.captureStackTrace')),
    ...rows('small', 'one descriptor', [O + '.getOwnPropertyDescriptor']),
    ...rows('small', 'one bound function with at most 16 arguments, and its name by length', [F + '.bind']),
    ...rows('small', 'an argument list of at most 16,384 entries for as long as the call runs', on(F, 'apply call')),
    ...rows('small', 'text joined from at most two strings, charged by its length', [P + '.toString', G + '.Error.prototype.toString', 'Symbol.prototype.toString']),
    ...rows('small', 'text of the program, which exists already', [F + '.toString']),
    ...rows('small', 'one iterator', ['arguments[Symbol.iterator]', ...on(A, 'keys entries'), ...on(T, 'entries keys values'), ...on(M, 'entries keys values'), ...on(E, 'entries values')]),
    ...rows('small', 'one result object, and a pair where the iterator makes one', ['ArrayIterator.prototype.next', 'StringIterator.prototype.next', 'MapIterator.prototype.next',
        'SetIterator.prototype.next', 'IteratorHelper.prototype.next', 'IteratorHelper.prototype.return', ...on('WrapForValidIterator.prototype', 'next return')]),
    ...rows('small', 'one helper object', [...on(I, 'map filter take drop flatMap'), G + '.Iterator.from', 'set ' + I + '.constructor', 'set ' + I + '[Symbol.toStringTag]']),
    ...rows('small', 'at most 1,100 characters', on('Number.prototype', 'toString toExponential toFixed toPrecision')),
    ...rows('small', 'one character for each argument', on(G + '.String', 'fromCharCode fromCodePoint')),
    ...rows('small', 'one view on a buffer that exists, or on its arguments', [T + '.subarray', 'TypedArray.of', G + '.DataView']),
    ...rows('small', 'an empty table', [M + '.clear', E + '.clear']),
];

const NOTHING = rows('none', '', [
    F, 'TypedArray', ...on(G, 'Number Boolean Iterator parseFloat parseInt isFinite isNaN __objspreadmeter __gas __depth_enter __depth_exit'),
    'get ' + F + '.arguments', F + '[Symbol.hasInstance]', 'arguments.callee', 'get error.stack', 'set error.stack',
    'get ' + I + '.constructor', 'get ' + I + '[Symbol.toStringTag]', I + '[Symbol.iterator]', ...on(I, 'reduce forEach some every find'),
    ...on(S, 'at charAt charCodeAt codePointAt endsWith includes indexOf isWellFormed lastIndexOf startsWith toString valueOf'),
    'Number.prototype.valueOf', ...on('Boolean.prototype', 'toString valueOf'), 'Symbol.prototype.valueOf', 'get Symbol.prototype.description',
    'Symbol.prototype[Symbol.toPrimitive]', G + '.Symbol.keyFor', ...on(G + '.Number', 'isFinite isInteger isNaN isSafeInteger'),
    ...on(G + '.Math', 'floor ceil round abs min max sign trunc'),
    'get TypedArray[Symbol.species]', ...on(T, 'buffer byteLength byteOffset length [Symbol.toStringTag]', 'get '),
    ...on(T, 'at copyWithin fill includes indexOf lastIndexOf reverse set toLocaleString every find findIndex findLast findLastIndex forEach reduce reduceRight some'),
    G + '.ArrayBuffer.isView', 'get ' + G + '.ArrayBuffer[Symbol.species]', ...on(B, 'byteLength maxByteLength resizable detached', 'get '), B + '.resize',
    ...on(D, 'buffer byteLength byteOffset', 'get '), ...WIDTHS.map((w) => D + '.get' + w), ...WIDTHS.map((w) => D + '.set' + w),
    ...on(O, 'hasOwn is getPrototypeOf isExtensible'), ...on(P, 'hasOwnProperty __lookupGetter__ __lookupSetter__ isPrototypeOf propertyIsEnumerable'), 'get ' + P + '.__proto__',
    G + '.Error.prepareStackTrace', G + '.JSON.isRawJSON', G + '.Array.isArray', ...['Array', 'Map', 'Set'].map((c) => 'get ' + G + '.' + c + '[Symbol.species]'),
    ...on(A, 'at lastIndexOf pop includes indexOf forEach every some reduce reduceRight find findIndex findLast findLastIndex'),
    ...on(M, 'get has delete forEach'), 'get ' + M + '.size', ...on(E, 'has delete forEach isSubsetOf isSupersetOf isDisjointFrom'), 'get ' + E + '.size',
    ...on(G + '.WeakMap.prototype', 'delete get has'), ...on(G + '.WeakSet.prototype', 'delete has'),
]);

const ROWS = [...BUILT, ...LISTED, ...IN_PLACE, ...SLOTS, ...SMALL, ...NOTHING];
const NATIVE_TREATMENT = new Map(ROWS);
if (NATIVE_TREATMENT.size !== ROWS.length) throw new Error('xchain-vm: a native has two treatments');

// Natives of the first two kinds, and natives no contract can reach, that the harness hands
// a contract's object to, and why the object cannot size what they make. A name that ends
// in ' this' covers the receiver only. Any other fails the treatment test.
const READERS = {
    'one property, prototype or brand, never a copy': ['Object.getOwnPropertyDescriptor', 'Object.getPrototypeOf', 'Object.prototype.hasOwnProperty', 'Array.isArray', 'ArrayBuffer.isView',
        'Object.prototype.__lookupGetter__', 'JSON.isRawJSON', 'Function.prototype.toString', 'Object.prototype.toString', 'Array.prototype.values', 'get Map.prototype.size', 'get Set.prototype.size', 'get TypedArray.prototype.length',
        'get TypedArray.prototype.byteLength', 'get ArrayBuffer.prototype.byteLength', 'String.prototype.valueOf', 'Number.prototype.valueOf', 'Boolean.prototype.valueOf',
        'WeakMap.prototype.get', 'WeakSet.prototype.has'],
    'a key list, paid by __amListed, __amPaidKeys or the walk that asked for it': ['Object.keys', 'Object.getOwnPropertyNames', 'Object.getOwnPropertySymbols'],
    'one store or one table entry, paid before the call': ['Reflect.set', 'WeakMap.prototype.set', 'WeakSet.prototype.add', 'Map.prototype.set', 'Set.prototype.add', 'Map.prototype.get'],
    'the constructor the contract names, called once with a length already paid': ['TypedArray.from this'],
    'converts one value to a string or a primitive': ['String.prototype.concat', 'String', 'Object', 'Symbol'],
};

module.exports = { NATIVE_TREATMENT, READERS };
