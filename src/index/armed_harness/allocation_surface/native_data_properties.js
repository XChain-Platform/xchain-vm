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
 * XChain VM: the own data properties of every value kind a contract can make
 *
 * The engine backs some own data properties with native code that runs on
 * every read (a bound function's name is built again each time). They are
 * not functions, so the price table and its surface walk cannot see them.
 * This table names every own key of every value kind a contract can make,
 * with how its read is paid. A key a later engine adds to one of these kinds
 * fails the surface test until it is classified here.
 ********************************************************************/
// @ts-nocheck
'use strict';

// How a read of the property is paid:
//   number   the value is a number or a boolean, nothing is allocated
//   shared   the value already exists (a name the function was compiled with)
//   plain    the harness turns it into a stored value once, when the value is made
//   priced   every read goes through a priced hook or accessor (see the price table)
//   lazy     made once per value on the first read; the value itself was paid for
//   element  an index key, stored with the value and paid when it was written
//   accessor an accessor pair whose functions are rows of the price table
const CLASSES = ['number', 'shared', 'plain', 'priced', 'lazy', 'element', 'accessor'];

// Kind name, the expression that makes one, and its own keys by class.
const KINDS = [
    ['function', 'function(){}', { length: 'number', name: 'shared', arguments: 'priced', caller: 'shared', prototype: 'lazy' }],
    ['arrow', '()=>1', { length: 'number', name: 'shared' }],
    ['method', '{m(){}}.m', { length: 'number', name: 'shared' }],
    ['class', 'class A{}', { length: 'number', name: 'shared', prototype: 'lazy' }],
    ['derivedClass', 'class B extends Array{}', { length: 'number', name: 'shared', prototype: 'lazy' }],
    ['boundFunction', '(function(){}).bind()', { length: 'number', name: 'plain' }],
    ['boundTwice', '(function(){}).bind().bind(null,1)', { length: 'number', name: 'plain' }],
    ['array', '[1]', { length: 'number' }],
    ['stringObject', 'new String("ab")', { length: 'number' }],
    ['numberObject', 'new Number(1)', {}],
    ['booleanObject', 'new Boolean(true)', {}],
    ['symbolObject', 'Object(Symbol.iterator)', {}],
    ['arguments', '(function(){return arguments})(1)', { length: 'number', callee: 'shared', '[Symbol.iterator]': 'shared' }],
    ['strictArguments', '(function(){"use strict";return arguments})(1)',
        { length: 'number', callee: 'shared', '[Symbol.iterator]': 'shared' }],
    ['thrownError', '(function(){try{null.x}catch(e){return e}})()', { stack: 'accessor', message: 'shared' }],
    ['madeError', 'new Error("m")', { stack: 'accessor', message: 'shared' }],
    ['map', 'new Map()', {}],
    ['set', 'new Set()', {}],
    ['typedArray', 'new Uint8Array(2)', {}],
    ['arrayBuffer', 'new ArrayBuffer(2)', {}],
    ['arrayIterator', '[].values()', {}],
    ['object', '({})', {}],
];

// Contract source that returns { kind: [own keys] } for every kind above, index keys
// folded into one '<index>' entry.
function kindKeysSource() {
    return 'module.exports=function(){var o={},v,k,i,ks;' + KINDS.map(([name, expr]) =>
        'v=(' + expr + ');ks=Object.getOwnPropertyNames(v).concat(Object.getOwnPropertySymbols(v).map(function(s){' +
        'return "["+String(s).slice(7,-1)+"]"}));o[' + JSON.stringify(name) + ']=ks.map(function(x){' +
        'return String(x>>>0)===x?"<index>":x}).filter(function(x,j,a){return a.indexOf(x)===j});').join('') +
        'return JSON.stringify(o)};';
}

module.exports = { NATIVE_DATA_CLASSES: CLASSES, NATIVE_DATA_KINDS: KINDS, kindKeysSource };
