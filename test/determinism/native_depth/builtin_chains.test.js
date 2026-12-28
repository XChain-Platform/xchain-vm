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

const HELPER = path.join(__dirname, 'helpers', 'builtin_chains.js');

function probe(stackSize) {
    return new Promise((resolve, reject) => {
        execFile(process.execPath, ['--stack-size=' + stackSize, HELPER], { maxBuffer: 1 << 24, env: { ...process.env, FC_SEED: '1' } },
            (error, stdout, stderr) => (error ? reject(new Error(stderr.slice(-400) || error.message)) : resolve(JSON.parse(stdout.slice(stdout.lastIndexOf('\n'))))));
    });
}

describe('native depth rule over a chain of every builtin', function () {
    this.timeout(180000);

    it('ends each chain the same way at the default stack and at the smallest supported one', async function () {
        const [standard, small] = await Promise.all([probe(984), probe(600)]);
        assert.ok(Object.keys(standard).length > 300, 'the walk found ' + Object.keys(standard).length + ' builtins');
        assert.deepStrictEqual(small, standard);
        const ends = Object.values(standard).map(([end]) => end);
        assert.ok(ends.includes('out_of_stack: maximum call depth exceeded'), 'no chain reached the budget');
    });
});
