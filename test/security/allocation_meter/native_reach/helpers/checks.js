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
 * What a case may end in. A call that reaches a native with a contract value either pays
 * for what the native builds or ends in one fixed error; both answers pass, so a fix may
 * charge, build the result in harness code, or refuse the shape.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');

// The engine's own size errors: seeing one means the native ran before the charge.
const ENGINE_SIZE_ERROR = /Invalid string length|allocation failed|Invalid (typed )?array( buffer)? length/;

// Reported instead of an uncaught error by programs that must keep running after one.
const REFUSED = 'catch(e){return "refused: "+e.message}';

// A host limit is never a fixed answer: where it lands depends on the machine.
const HOST_LIMIT = /^(timeout|out_of_memory|HARNESS_CAUGHT_THROW)/;

function ended(r) {
    assert.doesNotMatch(String(r.error), HOST_LIMIT);
    return !r.success || /^"refused: /.test(r.returnValue);
}

function assertNoEngineSizeError(r) {
    assert.doesNotMatch(String(r.error) + ' ' + String(r.returnValue), ENGINE_SIZE_ERROR);
}

// The route costs at least nine tenths of the plain way to build the same thing.
function paidLike(r) {
    assertNoEngineSizeError(r.hole);
    assert.strictEqual(r.clean.success, true, r.clean.error);
    if (ended(r.hole)) return;
    assert.ok(r.hole.gasUsed >= 0.9 * r.clean.gasUsed, 'paid ' + r.hole.gasUsed + ', the plain way pays ' + r.clean.gasUsed);
}

// The route costs at least this much gas more than the same program building nothing.
const paidOver = (gas) => (r) => {
    assertNoEngineSizeError(r.hole);
    assert.strictEqual(r.clean.success, true, r.clean.error);
    if (ended(r.hole)) return;
    const paid = r.hole.gasUsed - r.clean.gasUsed;
    assert.ok(paid >= gas, 'paid ' + paid + ' gas, needs ' + gas);
};

// Past the limit the call ends in an error, as the plain way does; within it, it works.
function boundedDepth(r) {
    assert.strictEqual(r.clean.success, false, 'the plain way is bounded');
    if (r.shallow) assert.strictEqual(r.shallow.success, true, r.shallow.error);
    assert.ok(ended(r.hole), 'finished with ' + String(r.hole.returnValue).slice(0, 60));
}

// Everything but the gas is what the untouched program gives.
function sameOutcome(r) {
    const { gasUsed: _hole, ...hole } = r.hole;
    const { gasUsed: _clean, ...clean } = r.clean;
    assert.deepStrictEqual(hole, clean);
}

// As sameOutcome, or an error where the route is refused.
function sameOrEnded(r) {
    if (!ended(r.hole)) sameOutcome(r);
}

// The same result in every process, then the case's own check.
async function runCase(c) {
    // Loaded here because the case tables it reads use the checks above.
    const { allResults } = require('./run_cases.js');
    const all = await allResults(), first = {}, heap = {};
    for (const name of Object.keys(c.programs)) {
        const runs = all[c.title + '/' + name];
        for (const run of runs) assert.strictEqual(run.result, runs[0].result, name + ' differs between processes');
        first[name] = JSON.parse(runs[0].result);
        heap[name] = runs.map((run) => run.heapBytes);
    }
    c.check(first, heap);
}

module.exports = { REFUSED, paidLike, paidOver, boundedDepth, sameOutcome, sameOrEnded, runCase };
