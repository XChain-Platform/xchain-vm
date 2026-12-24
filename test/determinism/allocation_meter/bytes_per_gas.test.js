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
 * XChain VM: live and garbage bytes per gas under the allocation meter
 *
 * bytes_per_gas.json holds two figures for every row of the closed syntax table
 * and every allowed built-in. live_per_gas is the most the isolate held after a
 * full collection; a contract that spends the whole gas ceiling at that rate must
 * stay under half the fixed heap, so it cannot end on memory. bytes_per_gas also
 * counts garbage as if no collection ever ran. The isolate collects everything
 * before it gives up on memory, so garbage alone does not end a run; the figure
 * is recorded for its cost in collection time, and the last test here runs the
 * worst garbage makers in a heap a fourteenth of the size and requires the same
 * outcome. The table is regenerated with helpers/measure_bytes_per_gas.js; it
 * goes stale when any source it was measured on changes.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ALLOCATION_SYNTAX_ROWS } = require('../../../src/metering/allocation_syntax.js');
const { PRICE_TABLE } = require('../../../src/index/armed_harness/allocation_surface/price_table.js');
const { ALLOCATION_HEAP_LIMIT_MB } = require('../../../src/metering/allocation_costs.js');
const { DEFAULT_GAS_CEILING } = require('../../../src/toolkit/simulator.js');
const { MEASURED_SOURCES, syntaxMeasureRows, builtinMeasureRows } = require('./helpers/bytes_per_gas_rows.js');
const { measure } = require('./helpers/sweep_probe.js');

const TABLE = require('./bytes_per_gas.json');
const ROOT = path.join(__dirname, '..', '..', '..');
// Half the 112 MB heap these programs were first held to. The limit is far above it now;
// this line shows when a price stops covering what it pays for.
const HALF_HEAP = 56 * 1048576;

// The smallest heap an isolate can be given, in MB.
const SMALL_HEAP_MB = 8;

const over = (entries) => Object.entries(entries)
    .filter(([, e]) => !(TABLE.boot_live_bytes + e.live_per_gas * DEFAULT_GAS_CEILING <= HALF_HEAP))
    .map(([name, e]) => name + ' ' + e.live_per_gas + ' live bytes per gas (' + e.live_row + ')');
const measured = (e) => !!e && Number.isFinite(e.bytes_per_gas) && Number.isFinite(e.live_per_gas);

describe('live and garbage bytes per gas under the allocation meter', function () {
    it('was measured at the heap limit and gas ceiling in force', function () {
        assert.strictEqual(TABLE.heap_limit_mb, ALLOCATION_HEAP_LIMIT_MB);
        assert.strictEqual(TABLE.gas_ceiling, DEFAULT_GAS_CEILING);
        assert.ok(TABLE.boot_live_bytes > 0 && TABLE.boot_live_bytes < HALF_HEAP);
    });

    it('was measured on the sources in this tree', function () {
        const stale = MEASURED_SOURCES.filter((file) => crypto.createHash('sha256')
            .update(fs.readFileSync(path.join(ROOT, file))).digest('hex') !== TABLE.sources[file]);
        assert.deepStrictEqual(stale, [], 'regenerate bytes_per_gas.json: changed since measured');
    });

    it('has no row that ended on memory or killed its process', function () {
        assert.deepStrictEqual(TABLE.failed, []);
    });

    it('has a measurement for every row of the closed syntax table', function () {
        const missing = Object.keys(ALLOCATION_SYNTAX_ROWS)
            .filter((type) => !measured(TABLE.syntax[type]));
        assert.deepStrictEqual(missing, []);
    });

    it('has a measurement for every built-in the allow-list admits', function () {
        const missing = [...PRICE_TABLE].filter(([, price]) => price.class !== 'refused')
            .map(([name]) => name).filter((name) => !measured(TABLE.builtins[name]));
        assert.deepStrictEqual(missing, []);
    });

    it('keeps what every syntax row holds under half the heap at the gas ceiling', function () {
        assert.deepStrictEqual(over(TABLE.syntax), []);
    });

    it('keeps what every built-in holds under half the heap at the gas ceiling', function () {
        assert.deepStrictEqual(over(TABLE.builtins), []);
    });

    it('ends the worst garbage makers the same way in a heap fourteen times smaller', async function () {
        this.timeout(120000);
        const rows = new Map(syntaxMeasureRows().concat(builtinMeasureRows()).map((r) => [r.name, r]));
        const worst = Object.values(TABLE.syntax).concat(Object.values(TABLE.builtins))
            .sort((a, b) => b.bytes_per_gas - a.bytes_per_gas).slice(0, 6)
            .map((e) => rows.get(e.row.replace(/ \[no-opt\]$/, '')));
        for (const row of worst) {
            const full = await measure(row, 'regtest'), small = await measure(row, 'regtest', SMALL_HEAP_MB);
            assert.ok(small.limit < full.limit / 8, row.name + ' ran with a limit of ' + small.limit);
            assert.match(full.status, /^out_of_gas/, row.name);
            assert.deepStrictEqual([small.status, small.gas], [full.status, full.gas], row.name);
        }
    });
});
