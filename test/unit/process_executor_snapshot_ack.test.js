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

const S = require('../integration/process_executor.test/support/executor_setup.js');
const ProcessExecutor = require('../../src/process-executor.js');
const { HostFaultError } = require('../../src/errors.js');
const { WorkerSnapshotChannel, MAX_UNACKED_SNAPSHOT_LOSSES } =
    require('../../src/process_executor/snapshot_channel.js');

const assert = S.assert;
const CODE = "module.exports = function(){ return xchain.crossChain.getAttestation('BTC', 7); };";
const SNAPSHOT = {
    attestations: { 'BTC:7': 'attested-value-7' },
    settled: { 'BTC:7': true },
    calls: { abcd: { status: 'ok', payload: 'p' } }
};

function newExecutor() {
    return new ProcessExecutor({
        gasSchedule: S.GAS_SCHEDULE,
        gasCeiling: S.GAS_CEILING,
        limits: S.LIMITS
    });
}

// Wait for ready, the broken latch or shutdown; the executor's ready timeout bounds the wait.
async function waitReady(exec) {
    while (!exec._sawReady && !exec._broken && !exec._shuttingDown)
        await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(exec._sawReady, 'worker never became ready');
}

function opts() {
    return Object.assign({}, S.BASE, {
        code: CODE,
        crossChainData: JSON.parse(JSON.stringify(SNAPSHOT))
    });
}

function optsWithAttestation(value) {
    const out = opts();
    out.crossChainData.attestations['BTC:7'] = value;
    return out;
}

let exec;

async function cleanUpExecutor() {
    if (exec) await exec.shutdown();
    exec = null;
}

function captureFrames() {
    const frames = [];
    const child = exec._child;
    const realSend = child.send.bind(child);
    child.send = function (msg, ...rest) {
        frames.push(JSON.parse(JSON.stringify(msg)));
        return realSend(msg, ...rest);
    };
    return { child, frames, realSend };
}

async function sendsOneSnapshotPerBlock() {
    exec = newExecutor();
    await waitReady(exec);
    const { frames } = captureFrames();

    exec.beginBlock();
    const first = await exec.execute(opts());
    const second = await exec.execute(opts());
    exec.endBlock();

    assert.deepStrictEqual(frames.map((frame) => frame.type),
        ['beginBlock', 'snapshot', 'execute', 'execute', 'endBlock']);
    assert.deepStrictEqual(frames[1].crossChainData, SNAPSHOT);
    assert.strictEqual(frames.filter((frame) => frame.type === 'snapshot').length, 1);
    for (const frame of frames.filter((item) => item.type === 'execute')) {
        assert.deepStrictEqual(frame.opts.crossChainData,
            { __xchainWorkerSnapshot: frames[1].token });
        assert.strictEqual(JSON.stringify(frame).includes('attested-value-7'), false);
    }
    for (const result of [first, second]) {
        assert.strictEqual(result.success, true, JSON.stringify(result));
        assert.strictEqual(JSON.parse(result.returnValue), 'attested-value-7');
    }
}

async function sendsFreshSnapshotForNextBlock() {
    exec = newExecutor();
    await waitReady(exec);
    const { frames } = captureFrames();

    for (let block = 0; block < 2; block++) {
        exec.beginBlock();
        const result = await exec.execute(opts());
        assert.strictEqual(result.success, true, JSON.stringify(result));
        exec.endBlock();
    }

    const snapshots = frames.filter((frame) => frame.type === 'snapshot');
    assert.strictEqual(snapshots.length, 2);
    assert.notStrictEqual(snapshots[0].token, snapshots[1].token);
}

async function sendsChangedSnapshotInline() {
    exec = newExecutor();
    await waitReady(exec);
    const { frames } = captureFrames();
    const warnings = [];
    const realWarn = process.emitWarning;
    process.emitWarning = (msg) => warnings.push(msg);
    try {
        exec.beginBlock();
        const first = await exec.execute(optsWithAttestation('attested-value-7'));
        const second = await exec.execute(optsWithAttestation('other-value'));
        assert.strictEqual(JSON.parse(first.returnValue), 'attested-value-7');
        assert.strictEqual(JSON.parse(second.returnValue), 'other-value');
        const snapshots = frames.filter((frame) => frame.type === 'snapshot');
        const executes = frames.filter((frame) => frame.type === 'execute');
        assert.strictEqual(snapshots.length, 1);
        assert.deepStrictEqual(executes[0].opts.crossChainData,
            { __xchainWorkerSnapshot: snapshots[0].token });
        assert.deepStrictEqual(executes[1].opts.crossChainData,
            optsWithAttestation('other-value').crossChainData);
        assert.strictEqual(exec._snapshots.inlineMismatches, 1);
        assert.strictEqual(warnings.length, 1);
        exec.endBlock();
    } finally { process.emitWarning = realWarn; }
}

function holdSnapshots() {
    const { child, frames, realSend } = captureFrames();
    let heldSnapshot;
    child.send = function (msg, ...rest) {
        frames.push(JSON.parse(JSON.stringify(msg)));
        if (msg.type === 'snapshot') {
            heldSnapshot = msg;
            return true;
        }
        return realSend(msg, ...rest);
    };
    return { child, frames, realSend, get heldSnapshot() { return heldSnapshot; } };
}

async function waitsForSnapshotAcknowledgement() {
    exec = newExecutor();
    await waitReady(exec);
    const held = holdSnapshots();

    exec.beginBlock();
    const resultPromise = exec.execute(opts());
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepStrictEqual(held.frames.map((frame) => frame.type), ['beginBlock', 'snapshot']);

    held.realSend(held.heldSnapshot);
    const result = await resultPromise;
    assert.strictEqual(result.success, true, JSON.stringify(result));
    assert.deepStrictEqual(held.frames.map((frame) => frame.type),
        ['beginBlock', 'snapshot', 'execute']);
}

async function ignoresStaleSnapshotAcknowledgement() {
    exec = newExecutor();
    await waitReady(exec);
    const held = holdSnapshots();

    exec.beginBlock();
    const resultPromise = exec.execute(opts());
    await new Promise((resolve) => setImmediate(resolve));
    exec.onMessage({ type: 'snapshotAck', token: 'stale-token' }, held.child);
    assert.deepStrictEqual(held.frames.map((frame) => frame.type), ['beginBlock', 'snapshot']);

    held.realSend(held.heldSnapshot);
    const result = await resultPromise;
    assert.strictEqual(result.success, true, JSON.stringify(result));
}

// Wait for the predicate, the broken latch or shutdown; the describe timeout catches a wedge.
async function waitFor(predicate, what) {
    while (!predicate() && !exec._broken && !exec._shuttingDown)
        await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(predicate(), 'timed out waiting for ' + what);
}

async function settlesHeldQueueWhenWorkerKeepsDyingUnacked() {
    exec = newExecutor();
    await waitReady(exec);
    const realSend = exec.send.bind(exec);
    exec.send = (msg) => (msg.type === 'snapshot' ? true : realSend(msg));

    exec.beginBlock();
    const outcome = exec.execute(opts()).then(() => null, (err) => err);
    let previous = null;
    for (let loss = 0; loss < MAX_UNACKED_SNAPSHOT_LOSSES; loss++) {
        await waitFor(() => exec._child && exec._child !== previous && exec._sawReady &&
            exec._snapshots.sent, 'a worker holding an unacknowledged snapshot');
        previous = exec._child;
        previous.kill('SIGKILL');
        await waitFor(() => exec._child !== previous, 'the lost worker to be handled');
    }

    const err = await outcome;
    assert.ok(err instanceof HostFaultError, 'held execution must reject with a host fault');
    assert.strictEqual(exec._broken, true);
    assert.strictEqual(exec._child, null, 'no further respawn once latched');
    assert.strictEqual(exec._queue.length, 0);
}

function newChannel() {
    const channel = new WorkerSnapshotChannel(() => true, () => {}, 60000);
    channel.hold(opts(), true);
    return channel;
}

function countsOnlyUnacknowledgedLosses() {
    const channel = newChannel();
    for (let loss = 1; loss < MAX_UNACKED_SNAPSHOT_LOSSES; loss++) {
        assert.strictEqual(channel.workerLost(), false);
        channel.workerSpawned();
        channel.hold(opts(), true);
    }
    assert.strictEqual(channel.workerLost(), true);
    channel.close();
}

function resetsLossCountOnAcknowledgement() {
    const channel = newChannel();
    for (let loss = 1; loss < MAX_UNACKED_SNAPSHOT_LOSSES; loss++) {
        channel.workerLost();
        channel.workerSpawned();
        channel.hold(opts(), true);
    }
    channel.onMessage({ type: 'snapshotAck', token: channel.token });
    assert.strictEqual(channel.workerLost(), false, 'a worker lost after its ack is not a stuck snapshot');
    channel.close();
}

function ignoresLossWithNoSnapshotOutstanding() {
    const channel = new WorkerSnapshotChannel(() => true, () => {}, 60000);
    for (let loss = 0; loss < MAX_UNACKED_SNAPSHOT_LOSSES + 2; loss++)
        assert.strictEqual(channel.workerLost(), false);
    channel.close();
}

function snapshotAcknowledgementTests() {
    this.timeout(30000);

    afterEach(cleanUpExecutor);
    it('sends one snapshot per block and keeps snapshot bytes out of execute frames',
        sendsOneSnapshotPerBlock);
    it('sends a fresh snapshot after the next block begins', sendsFreshSnapshotForNextBlock);
    it('sends a changed snapshot inline when endBlock was omitted', sendsChangedSnapshotInline);
    it('does not dispatch until the worker acknowledges the snapshot token',
        waitsForSnapshotAcknowledgement);
    it('ignores an acknowledgement carrying a stale token', ignoresStaleSnapshotAcknowledgement);
    it('rejects the held queue when workers keep dying before acknowledging the snapshot',
        settlesHeldQueueWhenWorkerKeepsDyingUnacked);
    it('latches only after consecutive losses with an unacknowledged snapshot',
        countsOnlyUnacknowledgedLosses);
    it('clears the unacknowledged-loss count on an accepted acknowledgement',
        resetsLossCountOnAcknowledgement);
    it('does not count worker losses when no snapshot is outstanding',
        ignoresLossWithNoSnapshotOutstanding);
}

(S.HAVE_IVM ? describe : describe.skip)('process executor snapshot acknowledgement',
    snapshotAcknowledgementTests);
