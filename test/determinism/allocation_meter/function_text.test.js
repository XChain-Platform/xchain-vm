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
 * XChain VM: the text kept for function toString, and the heap margin
 *
 * The kept text holds a nested function once for each function around it, and
 * it is in the compiled source before any gas is spent. Armed, text past the
 * free characters is paid for, and text no call can pay for is left out. The
 * margin rows hold the dearest programs known to a fifth of the heap limit,
 * and run one on five times the gas to show gas still ends it.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { meterCode } = require('../../../src/metering.js');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const { ALLOCATION_HEAP_LIMIT_MB, TEXT_CHARS_PER_GAS, FUNCTION_TEXT_FREE_CHARS,
    FUNCTION_TEXT_MAX_GAS } = require('../../../src/metering/allocation_costs.js');

const MIB = 1048576;
const FIFTH = ALLOCATION_HEAP_LIMIT_MB * MIB / 5;
const RULES = { specEvalOrder: true, meterCallSpread: true, meterRestPattern: true, meterToNumber: true, nativeStackTerminal: true };
const nested = (depth, steps, wide) => 'module.exports=function(){var a,b;' + (wide ? 'var t="\u0416";' : '') + 'return 1;' +
    '()=>{'.repeat(depth) + 'a<b;' + ';'.repeat(steps) + '}'.repeat(depth) + '};';

// The kept pairs a metered source carries, and the charge ahead of them.
function setupOf(source, meterAllocations) {
    const text = meterCode(source, { ...RULES, meterAllocations });
    const at = text.indexOf('__objspreadmeter([');
    const table = at < 0 ? [] : JSON.parse(text.slice(at + '__objspreadmeter('.length, text.indexOf(', 2);', at)));
    const charge = /__gas\((\d+)\);\s*$/.exec(text.slice(0, at));
    return { text, chars: table.flat().reduce((n, s) => n + s.length, 0), entries: table.length, charge: charge ? Number(charge[1]) : 0 };
}

async function run(code, network, gasCeiling) {
    const vm = createVM({ maxCpuTimeMs: 30000, gasCeiling: gasCeiling || 1000000 });
    let held = null;
    const dispose = vm.isolateManager.dispose.bind(vm.isolateManager);
    vm.isolateManager.dispose = (isolate) => {
        if (isolate && !isolate.isDisposed) { const h = isolate.getHeapStatisticsSync(); held = h.used_heap_size + h.externally_allocated_size; }
        dispose(isolate);
    };
    vm.beginBlock();
    try {
        const r = await execute(vm, code, { network, blockContext: { height: 0, timestamp: 1900000000, hash: 'function-text' } });
        return { error: r.error, gas: r.gasUsed, held };
    } finally { vm.endBlock(); }
}

// Functions and their prototypes kept with an unpaid two-byte program text beside them.
const filler = (room) => { const head = ';function zz(){var t="\u0416";' + '{'.repeat(45), tail = '}'.repeat(45) + '};';
    return head + ';'.repeat(room - Buffer.byteLength(head) - tail.length) + tail; };
const names = Array.from({ length: 300 }, (_, i) => 'f' + i);
const HOARD = 'module.exports=function(){var K=globalThis.K=[];for(;;){' + names.map((n) => 'function ' + n + '(){}').join(';') + ';K[K.length]=[' + names.map((n) => n + '.prototype').join() + ']}}';
const MIXED = HOARD + filler(12200 - HOARD.length);

describe('function text under the allocation meter', function () {
    this.timeout(120000);

    it('leaves text within the free characters unpaid', function () {
        const s = setupOf(nested(3, 4), true);
        assert.ok(s.entries > 0 && s.chars <= FUNCTION_TEXT_FREE_CHARS, JSON.stringify([s.entries, s.chars]));
        assert.ok(s.charge <= 1, String(s.charge));
    });

    it('charges the text price past the free characters, ahead of the text', async function () {
        const s = setupOf(nested(20, 100), true);
        assert.strictEqual(s.charge, Math.ceil((s.chars - FUNCTION_TEXT_FREE_CHARS) / TEXT_CHARS_PER_GAS));
        assert.ok(s.charge > 50000, String(s.charge));
        const r = await run(nested(20, 100), 'regtest');
        assert.strictEqual(r.error, null);
        assert.ok(r.gas > s.charge, r.gas + ' <= ' + s.charge);
    });

    it('leaves out text no call can pay for, and gas ends the run', async function () {
        for (const wide of [false, true]) {
            const source = nested(20, 12000, wide), s = setupOf(source, true);
            assert.strictEqual(s.entries, 0);
            assert.ok(s.charge > FUNCTION_TEXT_MAX_GAS, String(s.charge));
            const r = await run(source, 'regtest');
            assert.match(String(r.error), /^out_of_gas/);
            assert.ok(r.held > 0 && r.held < FIFTH / 2, String(r.held));
        }
    });

    it('keeps every character and charges nothing where the meter is not armed', function () {
        const armed = setupOf(nested(20, 100), true), off = setupOf(nested(20, 100), false);
        assert.ok(off.chars > FUNCTION_TEXT_FREE_CHARS && off.entries === armed.entries);
        assert.ok(off.charge <= 1, String(off.charge));
    });

    it('holds the dearest programs known to a fifth of the heap limit', async function () {
        for (const [name, code, least] of [['text near the size limit', nested(20, 150, true), 6], ['functions beside program text', MIXED, 16]]) {
            const r = await run(code, 'regtest');
            assert.match(String(r.error), /^(null|out_of_gas)/, name);
            assert.ok(r.held > least * MIB && r.held < FIFTH, name + ' ' + r.held);
        }
    });

    it('still ends on gas with five times the budget', async function () {
        const r = await run(HOARD, 'regtest', 5000000);
        assert.match(String(r.error), /^out_of_gas/);
        assert.ok(r.held > 128 * MIB, String(r.held));
    });
});
