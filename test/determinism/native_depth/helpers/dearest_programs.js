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
 * The programs that took the most native stack of all that were recorded while the depth
 * rule was made, one or more per kind. Each is code(depth) with the deepest depth that
 * still finishes: under the limits as they are, and with every limit multiplied by 20.
 ********************************************************************/
// @ts-nocheck
'use strict';

const list = (count, item) => Array(count).fill(item).join(',');
const PATTERN = '['.repeat(22) + ']'.repeat(22);
const BOUND = '.bind(null,' + list(15, 1) + ')';
const STORE = 'xchain.state.set("k",1);return 1}';

// f runs itself through step. Its frame is wide, and the deepest call compiles leaf.
const wideFrame = (setup, step, leaf) => (n) => 'module.exports=function(xchain){var n=' + n + ',q;' + setup +
    'function g(){if(n<-1){' + leaf + '}}function f(){if(n<0)' + PATTERN + '=n;n-->0?' + step + ':g()}f();' + STORE;
const SETTER = 'globalThis.__defineSetter__("z",f' + BOUND + ');';
const SUM = Array(160).fill('n').join('+');

// Builtins that call each other with no contract frame in between.
const nested = (step) => (n) => 'module.exports=function(xchain){var g=function(){return 0};for(var i=0;i<' + n + ';i++)g=' + step +
    ';try{g()}catch(e){}' + STORE;
const FIRST_ITEM = '(function(g){var o={length:1};o.__defineGetter__(0,g);return o})(g)';
const onItem = (name) => nested('[].' + name + '.bind(' + FIRST_ITEM + ',' + list(15, 0) + ')');
const SHIFTS = 'function sh(q){var a={length:1};a.__defineGetter__(0,q);return [].shift.bind(a)}';
const shifts = (count, inner) => 'sh('.repeat(count) + inner + ')'.repeat(count);

module.exports = {
    'wide setter over a deep first compile': wideFrame(SETTER, 'z=1', '(()=>' + SUM + ')()'),
    'wide setter': wideFrame(SETTER, 'z=1', ''),
    'wide setter over a first compile of a long sum': wideFrame(SETTER, 'z=1', 'n+'.repeat(170) + 'n'),
    'wide setter over a first compile of nested functions': wideFrame(SETTER, 'z=1', '(' + '()=>'.repeat(28) + '1)'),
    'wide setter through five shifts': wideFrame(SHIFTS + 'globalThis.__defineSetter__("z",' + shifts(5, 'f' + BOUND) + ');', 'z=1', '(()=>' + SUM + ')()'),
    'wide key write': wideFrame('var o={},k={toString:f' + BOUND + '};', 'o[k]=1', '(()=>' + SUM + ')()'),
    'inherited setter': wideFrame('var p={};p.__defineSetter__("a",f' + BOUND + ');var o={__proto__:p};', 'o.a=1', ''),
    'shift in itself': nested('[].shift.bind(' + FIRST_ITEM + ')'),
    'shift with a long list in itself': onItem('shift'),
    'unshift in itself': onItem('unshift'),
    'splice in itself': onItem('splice'),
    'indexOf in itself': nested('[].indexOf.bind([2,1],1,{valueOf:g},' + list(14, 0) + ')'),
    'hasOwn in itself': nested('Object.hasOwn.bind(Object,{},{toString:g},' + list(14, 0) + ')'),
};
