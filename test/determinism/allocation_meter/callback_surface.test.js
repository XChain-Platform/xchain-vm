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
 * What a contract callback reaches while a built-in runs it (helpers/callback_walk.js)
 *
 * The walk starts from everything a callback is handed or can look up, for each built-in
 * that runs contract code, and must meet no function the plain surface walk did not.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { CASES, walkCallbacks } = require('./helpers/callback_walk.js');
const { PRICE_TABLE } = require('../../../src/index/armed_harness/allocation_surface/price_table.js');

// Built-ins that read nothing of what these cases plant, or refuse it before they do.
const RUNS_NOTHING = ['big', 'species slice', 'species concat', 'species splice', 'species flat', 'generic concat', 'generic reverse', 'generic push',
    'keys', 'getOwnPropertyDescriptors', 'getOwnPropertyNames', 'freeze', 'Boolean', 'Array', 'new Uint8Array', 'stringify list', 'math', 'require'];
// A length that is an accessor is charged as the longest there is.
const REFUSES = ['Array.from length'];

describe('allocation surface inside a callback', function () {
    this.timeout(300000);

    for (const poisoned of [false, true]) {
        it('reaches no function outside the price table' + (poisoned ? ' with every name a contract can write trapped' : ''), async function () {
            const out = await walkCallbacks(poisoned);
            assert.strictEqual(out.length, CASES.length);
            assert.deepStrictEqual(out.filter((r) => r.error && !(REFUSES.includes(r.name) && /^out_of_gas/.test(r.error))), []);
            assert.deepStrictEqual(out.filter((r) => r.rows && r.rows.length).map((r) => [r.name, r.rows]), []);
            assert.deepStrictEqual(out.filter((r) => !r.error && !r.steps).map((r) => r.name), RUNS_NOTHING);
            assert.strictEqual(out.some((r) => r.traps > 100), poisoned);
        });
    }

    it('would report a function the price table does not name', async function () {
        const [r] = await walkCallbacks(false, [['handed over', 'planted(Symbol.iterator in {}?0:hidden())}function hidden(){return (function(){return 1}).bind(null)']]);
        assert.ok(r.rows.length === 1 && r.rows[0] === 'arg0', JSON.stringify(r));
        assert.ok(!PRICE_TABLE.has('arg0'));
    });
});
