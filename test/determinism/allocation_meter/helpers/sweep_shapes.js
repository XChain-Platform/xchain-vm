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
 * Object inputs for the allocation sweep: every built-in that takes an object gets
 * one of each shape
 *
 * dense is index keys with no gap, sparse is a few index keys as far apart as an element
 * store still covers, wide is many named keys, nested is a chain of objects, and shared
 * is one small sparse object held many times, which a copy writes out each time.
 ********************************************************************/
// @ts-nocheck
'use strict';

const KEYED = 'Object.fromEntries(Array(';
const SHAPES = {
    dense: { object: KEYED + '400).fill(0).map(function(x,j){return [j,j]}))', array: 'Array(2000).fill(1.5)' },
    sparse: { object: '({1020:1,2560:1})', array: '(function(){var x=[1];x[1020]=1;x[2560]=1;return x})()' },
    wide: { object: KEYED + '700).fill(0).map(function(x,j){return ["k"+j,j]}))', array: 'Array(60).fill(0).map(function(x,j){return ["k"+j,{p:j,q:[j]}]})' },
    nested: { object: '(function(){var x={};for(var j=0;j<60;j++)x={n:x,9:j};return x})()', array: '(function(){var x=[1];for(var j=0;j<60;j++)x=[x,j];return x})()' },
    shared: { object: '(function(){var x={999:1,2500:1,3300:1},r={};for(var j=0;j<500;j++)r["k"+j]=x;return r})()', array: '(function(){var x={999:1,2500:1,3300:1};x.__defineGetter__("a",one);return Array(3900).fill(x)})()' },
};
const SHAPE_NAMES = Object.keys(SHAPES);

const O = 'globalThis.Object', J = 'globalThis.JSON', A = 'globalThis.Array.prototype', E = 'globalThis.Set.prototype';
const SHAPED = [];
// uses: [call template, form]; o is the object of the shape and r the array of it.
const shaped = (path, ...uses) => uses.forEach((use, i) => SHAPED.push([path, use, i]));

// toJSON makes the walk copy what holds it, and a replacer or reviver visits every key.
shaped(J + '.stringify', 'JSON.stringify(o)', 'JSON.stringify(r)', 'JSON.stringify({p:o,q:{toJSON:one}})', 'JSON.stringify([r,{toJSON:one}])', 'JSON.stringify(hooked)',
    'JSON.stringify({toJSON:function(){return o}},null,1)', 'JSON.stringify(o,function(k,v){return v})', 'JSON.stringify(r,Object.keys(o))');
shaped(J + '.parse', 'JSON.parse(ot)', 'JSON.parse(rt)', 'JSON.parse(ot,function(k,v){return v})');
for (const n of ['keys', 'values', 'entries', 'getOwnPropertyNames', 'getOwnPropertySymbols', 'getOwnPropertyDescriptors'])
    shaped(O + '.' + n, 'Object.' + n + '(o)', 'Object.' + n + '(r)');
shaped(O + '.assign', 'Object.assign({},o)', 'Object.assign([],o)', 'Object.assign({},r)');
shaped(O + '.fromEntries', 'Object.fromEntries(oe)', 'Object.fromEntries(Object.entries(r))');
shaped(O + '.groupBy', 'Object.groupBy(r,function(v,i){return i*7})', 'Object.groupBy(r,one)');
shaped('globalThis.Map.groupBy', 'Map.groupBy(r,function(v,i){return i})');
for (const n of ['freeze', 'seal', 'preventExtensions']) shaped(O + '.' + n, 'Object.' + n + '({...o})', 'Object.' + n + '(r.slice())');
shaped(O + '.create', 'Object.create({...o})');
shaped('globalThis.__objspread', '({...o})', '({m(){},...o,...o})', '({...r})');
shaped('globalThis.__arrspread', '[...r]', '[...r,...r]', '[...Object.keys(o)]');
shaped('globalThis.Array.from', 'Array.from(r)', 'Array.from(r,one)', 'Array.from({length:r.length,...o})');
for (const n of ['slice', 'concat', 'flat', 'toSorted', 'toReversed', 'toSpliced', 'join', 'entries']) shaped(A + '.' + n, 'r.' + n + '()');
shaped(A + '.flat', 'r.flat(Infinity)', '[r,r].flat(Infinity)');
shaped(A + '.concat', '[].concat(r,r)', '[o].concat(r)');
shaped(A + '.map', 'r.map(function(v){return v})');
shaped(A + '.filter', 'r.filter(one)');
shaped(A + '.flatMap', 'r.flatMap(function(v){return v})');
shaped(A + '.with', 'r.with(0,o)');
shaped(A + '.splice', 'r.slice().splice(0)');
shaped('globalThis.Set', 'new Set(r)', 'new Set(Object.keys(o))');
shaped('globalThis.Map', 'new Map(oe)');
shaped(E + '.union', 'new Set(r).union(new Set(Object.keys(o)))');
shaped('globalThis.AggregateError', 'new AggregateError(r)');
shaped('globalThis.String', 'String(r)');
shaped('globalThis.xchain.state.set', 'xchain.state.set("w",o)', 'xchain.state.set("w",r)');
shaped('globalThis.xchain.log', 'xchain.log(o)');
shaped('globalThis.xchain.emit.send', 'xchain.emit.send(o)');

const DECLARE = [['ot', 'JSON.stringify(o)'], ['rt', 'JSON.stringify(r)'], ['oe', 'Object.entries(o)'],
    ['hooked', '(function(){var x={...o};x.toJSON=undefined;x.last={toJSON:one};return x})()'], ['one', 'function(){return 1}']];

// One row per use and shape: every result kept, or the error a refusing call throws.
function shapeRows() {
    const rows = [];
    for (const [path, use, i] of SHAPED) for (const shape of SHAPE_NAMES) {
        const setup = 'var one=function(){return 1},o=' + SHAPES[shape].object + ',r=' + SHAPES[shape].array + ';' +
            DECLARE.filter(([n]) => n !== 'one' && new RegExp('\\b' + n + '\\b').test(use)).map(([n, v]) => 'var ' + n + '=' + v + ';').join('');
        rows.push({ name: path + ' direct ' + shape + ' x1 ' + i, setup, step: 'try{a.push(' + use + ')}catch(e){a.push(e)}' });
    }
    return rows;
}

module.exports = { shapeRows, SHAPE_NAMES, SHAPED };
