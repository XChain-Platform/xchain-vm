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
 **********************************************************************
 * The slowest programs a search found for each kind of work the allocation meter prices,
 * and a run that reports how long the engine worked on one.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { createVM, execute } = require('../../../fuzz/helpers/harness.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'work-pricing' };
const call = (body) => 'module.exports=function(){' + body + '};';
const loop = (setup, step, times) => call(setup + 'for(;;){' + (step + ';').repeat(times || 1) + '}');

// Keys an engine hash puts in few buckets, so a lookup walks past many of them.
const CLASHING = 'var K=[];for(var i=0;K.length<600;i++)K[K.length]=i*65536;';

const SLOW_PROGRAMS = {
    'throw through a hundred frames': call('function g(n){if(n)return g(n-1);throw 1}for(;;){try{g(100)}catch(e){}}'),
    'throws among many tries': call('for(;;){' + 'try{throw 1}catch(e){}'.repeat(200) + '}'),
    'an engine error in a long function': call('var u;for(;;){try{u.x}catch(e){}}' + ';'.repeat(20) + 'a=b;'.repeat(8000)),
    'remainder of a huge quotient': loop('var x=1.7e308;', 'x%3.3', 600),
    'long straight-line conditions': loop('var a=1,b=2,o={x:1};', 'a?b:o', 6000),
    'long straight-line logic': loop('var a=1,b=2,o={},z=[1];', 'a&&b&&o&&z&&a&&b', 3000),
    'texts that differ at the end': loop('var s="\\u0800".repeat(2000),t="\\u0800".repeat(1999)+"\\u0801";s[0];t[0];', 's<t', 4000),
    'equal texts': loop('var s="ab".repeat(20000),t="ab".repeat(20000);s[0];t[0];', 's===t', 400),
    'a text search that almost matches': loop('var s="a".repeat(9000),p="a".repeat(4000)+"b";s[0];p[0];', 's.indexOf(p)'),
    'lookups in one bucket': loop(CLASHING + 'var m=new Map();for(i=0;i<600;i++)m.set(K[i],1);', 'm.get(393216)', 3000),
    'a native callback over a set': loop('var m=new Set();for(var i=0;i<250;i++)m.add(i);', 'm.forEach(isNaN)'),
    'a sort of long texts': loop('var a=[];for(var i=0;i<60;i++)a[i]="a".repeat(4000)+(i%7);', 'a.sort()'),
    'shift of a small list': loop('var a=[1,2,3,4];', 'a.shift()'),
    'a text that is parsed': loop('var s="[[],[],[],[]]";', 'JSON.parse(s)'),
    'a logarithm in base two': loop('', 'xchain.math.log2("1.0000000001")').replace('function()', 'function(xchain)'),
};

/** Run code on the full gas of a block; ms is the time spent inside the engine. */
async function timed(code, gasCeiling = 1000000) {
    const vm = createVM({ gasCeiling });
    let ms = null;
    const dispose = vm.isolateManager.dispose.bind(vm.isolateManager);
    vm.isolateManager.dispose = (isolate) => {
        if (isolate && !isolate.isDisposed) ms = Number(isolate.wallTime) / 1e6;
        dispose(isolate);
    };
    vm.beginBlock();
    try {
        const { error, gasUsed, returnValue } = await execute(vm, code, { network: 'regtest', blockContext: BLOCK });
        return { error, gasUsed, returnValue, ms };
    } finally { vm.endBlock(); }
}

module.exports = { SLOW_PROGRAMS, call, loop, timed };
