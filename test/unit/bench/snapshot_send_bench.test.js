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
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
let HAVE_IVM = true;
try { require('isolated-vm'); } catch (e) { HAVE_IVM = false; }

const { makeSnapshot, run, runSize, summarizeSamples } = require('../../../bench/scenarios/snapshot_send.js');

const EXECUTIONS = 4;
const BLOCKS = 2;

function assertFiniteMs(value) {
    assert.ok(Number.isFinite(value) && value >= 0, 'bad timing: ' + value);
}

function snapshotShape() {
    const snapshot = makeSnapshot(3);
    assert.deepStrictEqual(snapshot.attestations, {});
    assert.deepStrictEqual(Object.keys(snapshot.settled), ['BTC:0', 'BTC:1', 'BTC:2']);
    assert.strictEqual(snapshot.settled['BTC:2'], true);
    assert.deepStrictEqual(snapshot.calls['0000000a'], undefined);
    assert.deepStrictEqual(snapshot.calls['00000002'], { status: 'ok', payload: 'p2' });
}

async function reportsFramesAndTimings() {
    const out = await run({ sizes: [10, 200], executions: EXECUTIONS, blocks: BLOCKS, samples: 1 });
    assert.strictEqual(out.results.length, 2);
    for (const r of out.results) {
        assert.strictEqual(r.bytes, Buffer.byteLength(JSON.stringify(makeSnapshot(r.entries))));
        assert.strictEqual(r.inline.snapshotFrames, 0);
        assert.strictEqual(r.inline.executeFramesWithSnapshot, EXECUTIONS);
        assert.strictEqual(r.perBlock.snapshotFrames, BLOCKS);
        assert.strictEqual(r.perBlock.executeFramesWithSnapshot, 0);
        for (const ms of [r.inline.ms, r.inline.perExecMs, r.perBlock.ms, r.perBlock.perBlockMs]) {
            assertFiniteMs(ms);
        }
    }
}

// Use pairs whose median-ratio pair differs from each mode's median, so any other pick shows.
function reportsTheMedianRatioPair() {
    const pair = (tag, inlineMs, perBlockMs) => ({
        inline: { tag, ms: inlineMs }, perBlock: { tag, ms: perBlockMs }, ratio: perBlockMs / inlineMs
    });
    const pairs = [pair('p0', 10, 50), pair('p1', 50, 100), pair('p2', 30, 15)];
    const s = summarizeSamples(pairs);
    assert.strictEqual(s.comparison.medianRatio, 2);
    assert.deepStrictEqual(s.comparison.sampleRatios, [5, 2, 0.5]);
    assert.deepStrictEqual(s.inline, { tag: 'p1', ms: 50, medianMs: 30, sampleMs: [10, 50, 30] });
    assert.deepStrictEqual(s.perBlock, { tag: 'p1', ms: 100, medianMs: 50, sampleMs: [50, 100, 15] });
    assert.deepStrictEqual(pairs.map((p) => p.inline.tag), ['p0', 'p1', 'p2'], 'samples keep run order');
}

// Record the call order with fake measures; each sample's ratio picks out its pair.
async function alternatesWhichModeRunsFirst() {
    const calls = [];
    const measures = {
        inline: async (snapshot, executions) => {
            calls.push('inline');
            return { ms: 10, executions };
        },
        perBlock: async (snapshot, executions, blocks) => {
            calls.push('perBlock');
            return { ms: 10 * calls.length, blocks };
        }
    };
    const r = await runSize(5, EXECUTIONS, BLOCKS, 3, measures);
    assert.deepStrictEqual(calls, ['inline', 'perBlock', 'perBlock', 'inline', 'inline', 'perBlock']);
    assert.deepStrictEqual(r.comparison.sampleRatios, [2, 3, 6]);
    assert.strictEqual(r.comparison.medianRatio, 3);
    assert.strictEqual(r.perBlock.ms, 30);
    assert.strictEqual(r.samples, 3);
    assert.strictEqual(r.bytes, Buffer.byteLength(JSON.stringify(makeSnapshot(5))));
}

function snapshotSendBenchTests() {
    this.timeout(60000);

    it('makeSnapshot builds settled and calls maps for each entry', snapshotShape);
    it('counts snapshot frames and execute frames carrying the snapshot, around beginBlock',
        reportsFramesAndTimings);
    it('reports the sample pair with the median ratio beside each mode median', reportsTheMedianRatioPair);
    it('alternates which mode runs first across paired samples', alternatesWhichModeRunsFirst);
}

(HAVE_IVM ? describe : describe.skip)('snapshot send bench', snapshotSendBenchTests);
