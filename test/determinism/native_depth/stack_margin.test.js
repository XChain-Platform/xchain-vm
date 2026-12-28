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
 * The depth budget ends every program long before the stack a contract is given does.
 *
 * With every depth limit multiplied by 20 the programs that take the most stack still
 * finish at the last depth the raised budget holds and end on it one step deeper. A stack
 * that gave out first would end them at another depth, so the depths are stated exactly.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const path = require('path');
const { execFile } = require('child_process');
const PROGRAMS = require('./helpers/dearest_programs.js');

const HELPER = path.join(__dirname, 'helpers', 'probe_dearest_programs.js');
const RAISED_LIMITS = path.join(__dirname, 'helpers', 'raised_limits.js');
const RAISED = 20, SHARDS = 3;
const FAULT = 'out_of_stack: maximum call depth exceeded';

// [the deepest depth that finishes, the same with every limit multiplied].
const DEEPEST = {
    'wide setter over a deep first compile': [252, 5116],
    'wide setter': [252, 5116],
    'wide setter over a first compile of a long sum': [242, 5106],
    'wide setter over a first compile of nested functions': [252, 5116],
    'wide setter through five shifts': [65, 1319],
    'wide key write': [252, 5116],
    'inherited setter': [252, 5116],
    'shift in itself': [524, 10556],
    'shift with a long list in itself': [523, 10555],
    'unshift in itself': [523, 10555],
    'splice in itself': [261, 5277],
    'indexOf in itself': [261, 5277],
    'hasOwn in itself': [525, 10557],
};

function probe(names, column) {
    const depths = Object.fromEntries(names.map((name) => [name, [DEEPEST[name][column], DEEPEST[name][column] + 1]]));
    const raise = column === 1 ? { RAISED_LIMITS: String(RAISED), NODE_OPTIONS: '--require=' + RAISED_LIMITS } : {};
    return new Promise((resolve, reject) => {
        execFile(process.execPath, [HELPER, JSON.stringify(depths)], { maxBuffer: 1 << 24, env: { ...process.env, FC_SEED: '1', ...raise } },
            (error, stdout, stderr) => (error ? reject(new Error(stderr.slice(-400) || error.message)) : resolve(JSON.parse(stdout.slice(stdout.lastIndexOf('\n'))))));
    });
}

async function ends(column) {
    const names = Object.keys(DEEPEST);
    return Object.assign({}, ...await Promise.all(Array.from({ length: SHARDS }, (_, i) => probe(names.filter((name, j) => j % SHARDS === i), column))));
}

describe('stack margin of the native depth budget', function () {
    this.timeout(480000);
    const expected = Object.fromEntries(Object.keys(DEEPEST).map((name) => [name, ['ok', FAULT]]));

    it('states a depth for every recorded program', function () {
        assert.deepStrictEqual(Object.keys(DEEPEST).sort(), Object.keys(PROGRAMS).sort());
    });

    it('ends the dearest programs on the budget', async function () {
        assert.deepStrictEqual(await ends(0), expected);
    });

    it('ends them on the budget with every limit multiplied by twenty', async function () {
        assert.deepStrictEqual(await ends(1), expected);
    });
});
