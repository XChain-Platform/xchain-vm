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
 * Gas ends every known program long before the wall clock does. The clock is a host fault,
 * so a program that could reach it would stop every node; this holds the slowest ones known
 * to a tenth of it, on whatever host runs the test.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const { HOST_FAULT_WALL_MS, CONSENSUS_MAX_WALL_MS } = require('../../../src/consensus-wall-clock.js');
const { SLOW_PROGRAMS, timed } = require('./helpers/slow_programs.js');

const MARGIN = 10;

describe('work pricing margin', function () {
    this.timeout(HOST_FAULT_WALL_MS);

    it('the clock is far above the clock that settles a result below the allocation meter', function () {
        assert.strictEqual(HOST_FAULT_WALL_MS, 120000);
        assert.ok(HOST_FAULT_WALL_MS > CONSENSUS_MAX_WALL_MS);
    });

    for (const [name, code] of Object.entries(SLOW_PROGRAMS)) it('gas ends ' + name + ' within a tenth of the clock', async function () {
        const { error, ms } = await timed(code);
        assert.match(String(error), /^out_of_gas/);
        assert.ok(ms > 0 && ms * MARGIN < HOST_FAULT_WALL_MS, Math.round(ms) + ' ms');
    });
});
