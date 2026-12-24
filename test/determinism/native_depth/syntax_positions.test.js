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
'use strict';

const assert = require('assert');
const path = require('path');
const { execFile } = require('child_process');
const { POSITIONS } = require('./helpers/syntax_positions.js');

const HELPER = path.join(__dirname, 'helpers', 'probe_syntax_positions.js');
const RAISED_LIMITS = path.join(__dirname, 'helpers', 'raised_limits.js');
const RAISED = 20;
const SHARDS = 2;

function probe(stackSize, env, ...args) {
    return new Promise((resolve, reject) => {
        execFile(process.execPath, ['--stack-size=' + stackSize, HELPER, ...args], { maxBuffer: 1 << 24, env: { ...process.env, FC_SEED: '1', ...env } },
            (error, stdout, stderr) => (error ? reject(new Error(stderr.slice(-400) || error.message)) : resolve(JSON.parse(stdout.slice(stdout.lastIndexOf('\n'))))));
    });
}

const inShards = async (stackSize, env, ...args) => Object.assign({}, ...await Promise.all(
    Array.from({ length: SHARDS }, (_, i) => probe(stackSize, env, i + '/' + SHARDS, ...args))));

describe('native depth rule over every syntax position', function () {
    this.timeout(480000);
    let standard, small, deepest;
    before(async function () {
        [standard, small, deepest] = await Promise.all([inShards(984, {}, 'ends'), inShards(600, {}, 'ends'), inShards(984, {}, 'deepest')]);
    });

    it('ends a wide recursion the same way at the default stack and at the smallest supported one', function () {
        assert.deepStrictEqual(small, standard);
        for (const name of Object.keys(POSITIONS)) {
            assert.match(standard[name + ' 1000 4'][0], /^ok /, name);
            assert.strictEqual(standard[name + ' 1000 150'][0], 'out_of_stack: maximum call depth exceeded', name);
        }
    });

    it('goes twenty times as deep under limits twenty times as high, so the stack never ends one', async function () {
        const depths = Object.fromEntries(Object.entries(deepest).map(([name, depth]) => [name, RAISED * depth]));
        assert.strictEqual(Object.keys(depths).length, 2 * Object.keys(POSITIONS).length);
        for (const [name, depth] of Object.entries(depths)) assert.ok(depth > 0, name);
        const raised = await inShards(984, { RAISED_LIMITS: String(RAISED), NODE_OPTIONS: '--require=' + RAISED_LIMITS }, 'finish', JSON.stringify(depths));
        assert.deepStrictEqual(Object.entries(raised).filter(([, end]) => end !== 'ok'), []);
        assert.strictEqual(Object.keys(raised).length, Object.keys(depths).length);
    });
});
