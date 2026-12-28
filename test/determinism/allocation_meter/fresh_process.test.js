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
const { spawn } = require('child_process');


const helper = path.join(__dirname, '..', 'helpers', 'probe_allocation_meter_heap.js');
const runScript = path.join(__dirname, '..', '..', 'helpers', 'deep_stack', 'run_script.js');
const shapes = [
    'object8', 'emptyObject', 'emptyArray', 'oneArray', 'nestedArrays', 'holeyArray',
    'wideObject', 'constructorFields', 'classInstance', 'propertyWrites',
    'functionExpression', 'arrowArguments', 'conditionalDeclaration',
    'objectCreateNull', 'objectCreateProto', 'boundFunction', 'arrayIterator',
    'stringConcatControl',
];

// Shapes whose allocations stay rooted in a global, so the heap read at dispose
// still holds everything the run kept alive.
const rootedShapes = ['wideContext', 'wideContextUnused', 'blockContext', 'argumentsObject',
    'applyArguments'];

// Builtin results, run-time sized writes, spreads and collection growth, all rooted.
const builtinShapes = ['arrayCall', 'arrayNew', 'arrayAlias', 'arrayApply', 'arrayMember',
    'lengthGrowth', 'indexPastLength', 'plainIndexGap', 'sliceCopy', 'splitChars', 'mapNumber',
    'arrayFrom', 'keysOfArray', 'entriesOfObject', 'assignObject', 'descriptors', 'jsonParseObjects',
    'jsonParseNumbers', 'arraySpread', 'objectSpread', 'fnArguments', 'iteratorToArray', 'groupBy',
    'setUnion', 'mapFromEntries', 'setFromArray', 'mapGrowth', 'setGrowth', 'hugeArray',
    'hugeAlias', 'hugeLength'];

// Length, object-key, pattern and for-head writes, native writers through call,
// apply and aliases, assign growth, computed literal keys and iterator drains.
const sinkShapes = ['lengthKey', 'lengthCompound', 'lengthValueOf', 'lengthPattern', 'lengthForIn',
    'objectKeyLength', 'indexPattern', 'indexForOf', 'arrayKey', 'pushApply', 'pushAlias', 'unshiftApply',
    'assignIndex', 'assignLength', 'literalKey', 'valuesSpread', 'entriesFrom', 'entriesToArray',
    'restIterator', 'argumentsSpread', 'filterBoolean', 'fillArrayLike', 'reverseArrayLike',
    'spreadGap', 'objectRestGap', 'fromEntriesGap', 'groupByGap'];

const REFUSED_SINK_SHAPES = ['lengthPattern', 'lengthForIn', 'indexPattern', 'indexForOf'];
const { ALLOCATION_SYNTAX_REFUSAL_GAS } = require('../../../src/metering/allocation_costs.js');

// Builtins whose result is sized by what their inputs reference. Without the
// activation the join, stringify and replace shapes build one oversized string per
// call that may or may not be collected before the heap is read, so their control
// is the length-limit test in output_builders.test.js; the flat and concat shapes
// keep what they build, so the heap reading is their control.
const outputShapes = ['flatNested', 'flatMapReturn', 'flatGetter', 'flatProto', 'joinRefs', 'joinSeparator',
    'joinNested', 'templateRefs', 'typedJoin', 'stringifyRefs', 'replaceAllString', 'replaceAllCallback',
    'replaceAllSuffix', 'flatSpecies', 'flatLeafGetter', 'concatRefs'];

// Run a shape and report a host abort as an outcome instead of a failure: without
// the activation, Map and Set growth can kill the process outright.
function outcome(shape, network) {
    return probe(shape, network).catch((error) => {
        if (!/FATAL ERROR|CALL_AND_RETRY_LAST|out of memory/i.test(String(error.message))) throw error;
        return { name: shape, status: 'host_died' };
    });
}

function probe(shape, network) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [runScript, helper, shape, network || 'regtest'], {
            env: { ...process.env, FC_SEED: process.env.FC_SEED || '1' },
        });
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (chunk) => { stdout += chunk; });
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        const timer = setTimeout(() => {
            if (child.exitCode === null && child.pid > 1) child.kill('SIGTERM');
            reject(new Error('allocation probe timed out: ' + shape));
        }, 60000);
        child.on('error', reject);
        child.on('close', (code) => {
            clearTimeout(timer);
            try {
                assert.strictEqual(code, 0, stderr || stdout);
                const jsonStart = stdout.lastIndexOf('\n[');
                assert.ok(jsonStart >= 0, stdout);
                const rows = JSON.parse(stdout.slice(jsonStart + 1));
                assert.strictEqual(rows.length, 1);
                resolve(rows[0]);
            } catch (error) { reject(error); }
        });
    });
}

async function mapLimit(values, limit, fn) {
    const results = new Array(values.length);
    let next = 0;
    async function worker() {
        while (next < values.length) {
            const index = next++;
            results[index] = await fn(values[index]);
        }
    }
    await Promise.all(Array.from({ length: limit }, worker));
    return results;
}

// Half the 112 MB heap these shapes were first held to, far under the limit in force.
const HELD_MAX = 56 * 1048576;
function assertHeadroom(row) {
    assert.strictEqual(row.status, 'out_of_gas', JSON.stringify(row));
    assert.strictEqual(row.gasUsed, 1000000);
    assert.ok(row.usedHeapBytes > 0, JSON.stringify(row));
    assert.ok(row.usedHeapBytes < HELD_MAX, JSON.stringify(row));
}

describe('allocation meter fresh-process determinism', function () {
    this.timeout(180000);

    it('reaches the gas ceiling with heap headroom for each reachable allocation shape', async function () {
        const rows = await mapLimit(shapes, 3, probe);
        for (const row of rows) assertHeadroom(row);
    });

    it('returns the same result in twenty fresh processes at the former wide-field boundary', async function () {
        const rows = await mapLimit(Array(20).fill('constructorFields'), 3, probe);
        for (const row of rows) assertHeadroom(row);
        assert.strictEqual(new Set(rows.map((row) => row.status)).size, 1);
    });

    it('charges captured scope slots and arguments objects so rooted heap stays under half', async function () {
        const rows = await mapLimit(rootedShapes, 3, probe);
        for (const row of rows) {
            assertHeadroom(row);
            // Used heap at dispose still counts uncollected garbage, so it bounds the live
            // bytes a last-resort collection would keep; committed pages stay inside the limit.
            assert.ok(row.totalHeapBytes < row.heapLimitBytes * 0.75, JSON.stringify(row));
        }
    });

    it('reaches the gas ceiling under half the heap for every builtin, write and collection shape', async function () {
        const rows = await mapLimit(builtinShapes, 3, probe);
        for (const row of rows) {
            assertHeadroom(row);
            assert.ok(row.totalHeapBytes < row.heapLimitBytes * 0.75, JSON.stringify(row));
        }
    });

    it('leaves the builtin, write and collection shapes unbounded without the activation', async function () {
        const control = ['arrayCall', 'arrayApply', 'lengthGrowth', 'indexPastLength', 'keysOfArray',
            'entriesOfObject', 'jsonParseObjects', 'objectSpread', 'setUnion', 'mapGrowth', 'setGrowth', 'hugeAlias'];
        const rows = await mapLimit(control, 3, (shape) => outcome(shape, 'mainnet'));
        for (const row of rows) {
            assert.ok(row.status === 'out_of_memory' || row.status === 'host_died' ||
                row.usedHeapBytes >= row.heapLimitBytes / 2, JSON.stringify(row));
        }
    });
});

describe('allocation meter fresh-process determinism', function () {
    this.timeout(180000);

    it('reaches the gas ceiling under half the heap for every write sink, native writer and iterator drain', async function () {
        const rows = await mapLimit(sinkShapes, 3, probe);
        for (const row of rows) {
            // A member target in a pattern or a for head is refused before it runs, for the
            // source lint and the one fixed refusal charge.
            if (REFUSED_SINK_SHAPES.includes(row.name)) {
                assert.strictEqual(row.status, 'error', JSON.stringify(row));
                assert.ok(row.gasUsed > ALLOCATION_SYNTAX_REFUSAL_GAS && row.gasUsed < 2 * ALLOCATION_SYNTAX_REFUSAL_GAS, JSON.stringify(row));
                continue;
            }
            assertHeadroom(row);
            assert.ok(row.totalHeapBytes < row.heapLimitBytes * 0.75, JSON.stringify(row));
        }
    });

    it('leaves every write sink, native writer and iterator drain shape unbounded without the activation', async function () {
        const rows = await mapLimit(sinkShapes, 3, (shape) => outcome(shape, 'mainnet'));
        for (const row of rows) {
            assert.ok(row.status === 'out_of_memory' || row.status === 'host_died' ||
                row.usedHeapBytes >= row.heapLimitBytes / 2, JSON.stringify(row));
        }
    });

    it('reaches the gas ceiling under half the heap for every flatten, join, stringify and replaceAll shape', async function () {
        const rows = await mapLimit(outputShapes, 3, probe);
        for (const row of rows) {
            assertHeadroom(row);
            assert.ok(row.totalHeapBytes < row.heapLimitBytes * 0.75, JSON.stringify(row));
        }
    });

    it('leaves the flatten and concat shapes past half the heap without the activation', async function () {
        const control = outputShapes.filter((shape) => /^flat|^concat/.test(shape));
        const rows = await mapLimit(control, 3, (shape) => outcome(shape, 'mainnet'));
        for (const row of rows) {
            assert.ok(row.status === 'out_of_memory' || row.status === 'host_died' ||
                row.usedHeapBytes >= row.heapLimitBytes / 2, JSON.stringify(row));
        }
    });

    it('leaves the same rooted shapes past half the heap without the activation', async function () {
        const rows = await mapLimit(rootedShapes, 3, (shape) => probe(shape, 'mainnet'));
        for (const row of rows) {
            assert.ok(row.status === 'out_of_memory' ||
                row.usedHeapBytes >= row.heapLimitBytes / 2, JSON.stringify(row));
        }
    });
});
