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
 * XChain VM: Worker (child side)
 *
 * Forked by src/process-executor.js. Holds ONE in-process XChainVM and runs
 * contract executions on its behalf. If a contract aborts V8, THIS process
 * dies and the parent maps it to a deterministic resource-failure result.
 * the indexer host stays alive.
 *
 * Messages are processed strictly sequentially (one execute at a time) to
 * preserve the synchronous execution the VM relies on: the block's reuse of
 * compiled contracts and its cross-chain snapshot both follow message order.
 ********************************************************************/
// @ts-nocheck

const XChainVM = require('./index.js');
const { HostFaultError } = require('./errors.js');
const { parentPort } = require('worker_threads');
const { onDeepStack } = require('./deep_stack/limits.js');
const { assertHostCanRun } = require('./process_executor/host_check.js');

let vm = null;

// Coverage-harness support. The isolate-execution code that runs ONLY
// in this forked child (this worker's message handlers plus sandbox.stripGlobals
// and the in-isolate paths of index.execute) is invisible to a parent-process
// coverage run unless the child flushes its V8 coverage to the NODE_V8_COVERAGE
// directory before the parent tears it down. The parent SIGKILLs the worker on
// shutdown/respawn (see process-executor.js), and SIGKILL cannot flush, so relying
// on clean exit alone loses the execute path (it raced the kill). Flushing after
// each execute writes the accumulated profile to disk deterministically. Guarded
// on NODE_V8_COVERAGE, so it is completely inert in production (which never sets
// it): the require and takeCoverage() only ever run under a coverage harness.
const COVERAGE_ON = !!process.env.NODE_V8_COVERAGE;
let _v8 = null;
function flushCoverage() {
    if (!COVERAGE_ON) return;
    try {
        if (!_v8) _v8 = require('v8');
        _v8.takeCoverage();
    } catch (e) { /* best-effort: coverage tooling only, never a runtime path */ }
}

// Sequential message queue: chain handlers so executes never interleave.
let chain = Promise.resolve();
function enqueue(fn) {
    chain = chain.then(fn).catch(() => {});
}

function send(msg) {
    if (onDeepStack()) { parentPort.postMessage(msg); return; }
    if (process.connected) {
        // process.send can fail SYNCHRONOUSLY (caught here) or ASYNCHRONOUSLY: the IPC
        // write is buffered and may fail later (e.g. EPIPE when the parent disconnected
        // during teardown). Per Node docs, an async failure with no send callback emits an
        // unhandled 'error' on the process and crashes the worker; passing a no-op callback
        // absorbs it. The worker is being torn down in that case, so the dropped message is
        // moot (the parent already reads execution results as a value, not from late IPC).
        try { process.send(msg, undefined, () => {}); } catch (e) { /* parent gone */ }
    }
}

// Tell the parent the host passed, and wait until the frame is written: the contract
// about to run may kill this process before a buffered one leaves it. Only the ordinary
// worker is asked, so the frame never has to cross the deep stack thread.
function reportHostProven(msg) {
    if (!process.connected) return Promise.resolve();
    return new Promise((resolve) => {
        try { process.send({ type: 'hostProven', id: msg.id, token: msg.token }, undefined, () => resolve()); }
        catch (e) { resolve(); }
    });
}

function handleInitMessage(msg) {
    // Force in-process mode in the child (never recurse into another fork).
    vm = new XChainVM(Object.assign({}, msg.config, { execution: 'in-process' }));
    send({ type: 'ready' });
}

function handleBeginBlockMessage() {
    enqueue(() => { if (vm) vm.beginBlock(); });
}

function handleEndBlockMessage() {
    enqueue(() => { if (vm) { vm.endBlock(); flushCoverage(); } });
}

// vm.execute() throwing is a HOST fault, not a contract outcome, and
// the pre-activation error shapes need OPPOSITE handling.
//
// A HostFaultError says THIS MACHINE cannot run the contract at all:
// index.js raises it when isolateManager.createIsolate() fails, and
// syntax.js raises it when the execute-time lint isolate cannot be
// spawned (reaching execute() through getLintVerdict, outside its own
// try block). Both are properties of this host's memory/thread budget,
// not of the contract, so every healthy peer commits a normal result
// for the same execution. Dying here handed the parent's crash clamp a
// dispatched entry, which resolved a committed
// 'out_of_resource: execution host terminated' at gasUsed = ceiling --
// a unilateral fork, and the exact laundering index.js:classifyError
// re-throws HostFaultError to prevent. Report it instead; the parent
// rejects the request so the caller HALTS and retries, which is the
// rule process_executor already enforces for queued and shutdown work.
// Tested with instanceof, never e.code or the message: an error that
// crossed the isolate boundary arrives as a plain host Error built from
// contract-controlled text, and a name/code match would let a contract
// spoof a chain-wide halt (same anti-spoof rule as classifyError).
//
// After the halt gate, any other throw also rejects through the host-fault
// reply. Before it, that throw still dies into the parent's deterministic
// host-termination machinery (onExit -> hostTerminatedResult), which clamps
// the request to its caller-funded ceiling identically on every validator.
function handleExecuteMessage(msg) {
    enqueue(async () => {
        let result;
        try {
            // This run has already cost one worker: prove the host before trying again.
            if (msg.proveHost) { assertHostCanRun(); await reportHostProven(msg); }
            result = await vm.execute(msg.opts);
        } catch (e) {
            const opts = msg.opts || {};
            const height = opts.blockContext && Number(opts.blockContext.height);
            const halt = XChainVM.isHostFaultHaltActive(
                opts.network, XChainVM.pkg3CoinFromAddress(opts.contractAddress), height);
            if (e instanceof HostFaultError || halt) {
                send({
                    type: 'hostfault',
                    id: msg.id,
                    token: msg.token,
                    reason: String((e && e.message) || 'executor unavailable').slice(0, 200)
                });
                // The caller halts before using this execution. Keep the worker
                // available for retry instead of turning the fault into a result.
                flushCoverage();
                return;
            }
            process.exit(1);
            return;
        }
        // Echo the dispatch token: the parent accepts a reply only for the dispatch it answers.
        send({ type: 'result', id: msg.id, token: msg.token, result });
        // Persist this execution's coverage before the parent can SIGKILL the
        // worker (inert unless a coverage harness set NODE_V8_COVERAGE).
        flushCoverage();
    });
}

function dispatchMessage(msg) {
    if (!msg) return;

    if (msg.type === 'init') {
        handleInitMessage(msg);
        return;
    }

    if (msg.type === 'beginBlock') {
        handleBeginBlockMessage();
        return;
    }

    if (msg.type === 'endBlock') {
        handleEndBlockMessage();
        return;
    }

    if (msg.type === 'execute') {
        handleExecuteMessage(msg);
        return;
    }
}

if (onDeepStack()) parentPort.on('message', dispatchMessage);
else process.on('message', dispatchMessage);

// Ignore group signals (Ctrl-C, a systemd control-group stop): the parent owns this
// worker's lifecycle and only ever kills it with SIGKILL, so the indexer's graceful
// drain finishes the in-flight block on real results instead of halting it.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => {});

// If the parent disconnects (shutdown / crash), flush any pending coverage
// (best-effort; races the parent's SIGKILL) and exit cleanly.
process.on('disconnect', () => { flushCoverage(); process.exit(0); });
