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
 * The arrow a parameter list runs in can be read, not run again
 *
 * Under the native depth rule a parameter list that runs code moves, with the body, into
 * an arrow the function calls inside its own guard. Contract code called from the list
 * can read that arrow through .caller. The guard counts one run, so a second one would be
 * a frame no budget sees: it ends in the depth fault instead.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'parameter-arrow' };
const FAULT = 'out_of_stack: maximum call depth exceeded';

async function run(body) {
    const vm = createVM({ maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try { return await execute(vm, 'module.exports=function(){' + body + '};', { network: 'regtest', blockContext: BLOCK }); }
    finally { vm.endBlock(); }
}

// g keeps the arrow the first time it runs. Each body then runs it again.
const KEEP = 'var K,n=0;function g(){if(!K)K=g.caller;return 1}';
const AGAIN = {
    'from the body it holds': 'function f(a=g()){n++;return n<3?K(""):n}return f()',
    'from the body, inside a try': 'function f(a=g()){n++;if(n<3)try{return K("")}catch(e){return "caught"}return n}return f()',
    'from its own list': 'function h(){n++;return n<3?K(""):n}function f(a=g(),b=h()){return b}return f()',
    'after its function returned': 'function f(a=g()){return a}f();return K("")',
    'through call, apply and bind': 'function f(a=g()){return a}f();return [()=>K.call(null,""),()=>K.apply(null,[""]),K.bind(null,"")][n]()',
    'as a callback': 'function f(a=g()){return a}f();return [""].map(K)',
    'from a setter': 'var o={set x([a=g()]){n++}};o.x=[];return K("",[])',
    'from a method': '({m({a}={a:g()}){return a}}).m();return K("")',
};

describe('the arrow a parameter list runs in', function () {
    this.timeout(60000);

    it('is what caller gives inside the list, and is not the function', async function () {
        const r = await run(KEEP + 'function f(a=g()){return a}f();return [typeof K,K===f]');
        assert.deepStrictEqual([r.error, r.returnValue], [null, '["function",false]']);
    });

    for (const [name, body] of Object.entries(AGAIN)) {
        it('ends in the depth fault when run again ' + name, async function () {
            const r = await run(KEEP + body);
            assert.deepStrictEqual([r.error, r.gasUsed], [FAULT, 1000000], r.returnValue);
        });
    }

    it('is made for a function that carries directives', async function () {
        const r = await run('function f(a=1+1){"one";"two";return a}var o={m({a}){"one";return a}},h=(a=[3])=>{"one";return a[0]};return [f(),o.m({a:4}),h()]');
        assert.deepStrictEqual([r.error, r.returnValue], [null, '[2,4,3]']);
    });

    it('runs none of the body for a call without its first argument', async function () {
        const r = await run(KEEP + 'function f(a=g()){n++;return a}f();try{K()}catch(e){return [e.name,n]}return n');
        assert.deepStrictEqual([r.error, r.returnValue], [null, '["TypeError",1]']);
    });

    it('leaves every ordinary call of the function as it was', async function () {
        const r = await run('var s=[];for(var k of ["undefined","0"])String.prototype.__defineGetter__(k,function(){s.push("read");return 1});' +
            'function f(a,b=a+1,c){return [this===undefined||this===globalThis,a,b,c,arguments.length,f.length]}' +
            'function deep(n,m=n-1){return n?deep(m):n}return [f(1),f(1,5,6,7),f.call(null,2,undefined),deep(100),s]');
        assert.deepStrictEqual([r.error, r.returnValue], [null, '[[true,1,2,null,1,1],[true,1,5,6,4,1],[true,2,3,null,2,1],0,[]]']);
    });
});
