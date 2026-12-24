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
const { FAULT, LADDERS, CHAINS, REPORTED } = require('./helpers/depth_programs.js');

const HELPER = path.join(__dirname, 'helpers', 'probe_native_depth.js');
// The engine default twice, double it, and the smallest stack the frame weights are sized for.
const STACKS = [984, 984, 1968, 600];

function probe(stackSize) {
    return new Promise((resolve, reject) => {
        execFile(process.execPath, ['--stack-size=' + stackSize, HELPER], { maxBuffer: 1 << 24, env: { ...process.env, FC_SEED: '1' } },
            (error, stdout, stderr) => (error ? reject(new Error(stderr.slice(-400) || error.message)) : resolve(JSON.parse(stdout.slice(stdout.lastIndexOf('\n'))))));
    });
}

describe('native depth rule in fresh processes', function () {
    this.timeout(180000);
    let runs;
    before(async function () { runs = await Promise.all(STACKS.map(probe)); });

    it('ends every program the same way and at the same gas at every stack size', function () {
        for (let i = 1; i < runs.length; i++) assert.deepStrictEqual(runs[i], runs[0], '--stack-size=' + STACKS[i]);
    });

    it('ends the programs that replace a primitive in one fixed way', function () {
        for (const [name, [, end]] of Object.entries(REPORTED)) assert.strictEqual(runs[0]['reported ' + name][0], end, name);
    });

    it('accepts a value at the structure limit and refuses the next level with one fault', function () {
        for (const name of Object.keys(LADDERS)) {
            assert.match(runs[0][name + ' 256'][0], /^ok /, name + ' 256');
            for (const depth of [257, 2300]) assert.deepStrictEqual(runs[0][name + ' ' + depth], [FAULT, 1000000], name + ' ' + depth);
        }
    });

    it('counts builtins that call each other', function () {
        for (const name of Object.keys(CHAINS)) {
            assert.match(runs[0]['chain ' + name + ' 60'][0], /^ok /, name);
            assert.deepStrictEqual(runs[0]['chain ' + name + ' 700'], [FAULT, 1000000], name);
        }
    });
});
