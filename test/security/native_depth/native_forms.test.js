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
 ********************************************************************/
// @ts-nocheck
// @ts-nocheck
'use strict';

const assert = require('assert');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');
const { FORMS, REFUSED, UNREAD, nesting } = require('../../determinism/native_depth/helpers/native_forms.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'native-forms' };
const FAULT = 'out_of_stack: maximum call depth exceeded';
const LADDER = [20, 60, 130, 264, 530];
// Each level quotes the text of the one before again, so its length runs out of gas first.
const GAS_FIRST = new Set(['toJSON', 'replacer']);
// Each level moves a function to another prototype, and a run may only move a few.
const MOVES_FIRST = new Set(['hasInstanceProtoGet', 'hasInstanceCall', 'hasInstanceSome', 'hasInstanceMethod']);

const vm = createVM({ maxCpuTimeMs: 30000 });
const runCode = (code, options) => execute(vm, code, { network: 'regtest', blockContext: BLOCK, ...options });
const run = (body, options) => runCode('module.exports=function(xchain){' + body + '}', options);
async function valueOf(body) {
    const result = await run(body);
    assert.strictEqual(result.success, true, result.error);
    return JSON.parse(result.returnValue);
}

describe('native depth forms', function () {
    this.timeout(120000);
    before(function () { vm.beginBlock(); });
    after(function () { vm.endBlock(); });

    for (const name of Object.keys(FORMS)) it('counts ' + name, async function () {
        assert.strictEqual((await runCode(nesting([name], 3))).returnValue, '1', 'three levels run');
        let result = { success: true };
        for (let i = 0; result.success; i++) {
            assert.ok(i < LADDER.length, 'no depth is refused');
            result = await runCode(nesting([name], LADDER[i]));
        }
        if (GAS_FIRST.has(name)) assert.match(result.error, /^out_of_gas:/);
        else if (MOVES_FIRST.has(name)) assert.strictEqual(result.error, 'error: too many prototype changes');
        else assert.deepStrictEqual([result.error, result.gasUsed], [FAULT, 1000000]);
    });

    for (const [name, [body, error]] of Object.entries(REFUSED)) it('refuses ' + name, async function () {
        assert.match((await run(body)).error, error);
    });

    for (const [name, body] of Object.entries(UNREAD)) it('never reads ' + name, async function () {
        assert.strictEqual(await valueOf(body), 0);
    });
});

describe('native depth argument slots', function () {
    this.timeout(60000);
    const forward = (calls, zeros) => 'var CL=(function(){}).__proto__.call,a=[];a.length=' + (calls + 1 + zeros) + ';a.fill(0);for(var i=0;i<' + calls +
        ';i++)a[i]=CL;a[' + calls + ']=function(){return arguments.length};return CL.apply(CL,a)';

    it('counts a long list again for each builtin that passes it on', async function () {
        const few = await run(forward(1, 4000));
        assert.strictEqual(few.success, true, few.error);
        assert.strictEqual((await run(forward(12, 4000))).error, FAULT);
        assert.strictEqual((await run(forward(12, 40))).success, true);
    });

    it('counts the arguments default constructors pass on', async function () {
        const chain = (n, args) => `var C=class{},a=[];a.length=${args};a.fill(1);for(var i=0;i<${n};i++)C=class extends C{};new C(...a);return 1`;
        assert.strictEqual((await run(chain(30, 0))).success, true);
        assert.strictEqual((await run(chain(30, 400))).error, FAULT);
        assert.strictEqual((await run(chain(10, 400))).success, true);
    });
});

describe('native depth stored state', function () {
    this.timeout(60000);
    const nest = (depth) => { let value = 1; for (let i = 0; i < depth; i++) value = [value]; return value; };

    it('ends a run over a stored value past the limit before it starts, in-process and in the worker', async function () {
        const worker = createVM();
        worker._executor = { execute: () => Promise.reject(new Error('handed to the worker')) };
        for (const depth of [257, 9000]) {
            const results = [await run('return 1', { state: { deep: nest(depth) } }),
                await execute(worker, 'module.exports=function(){return 1}', { network: 'regtest', blockContext: BLOCK, state: { deep: nest(depth) } })];
            for (const result of results) assert.deepStrictEqual([result.error, result.gasUsed], [FAULT, 1000000]);
        }
        assert.strictEqual((await run('return 1', { state: { deep: nest(256) } })).success, true);
        const below = { network: 'mainnet', blockContext: BLOCK, state: { deep: nest(257) } };
        assert.match((await execute(worker, 'module.exports=function(){return 1}', below)).error, /handed to the worker/);
    });
});
