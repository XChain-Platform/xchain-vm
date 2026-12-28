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
 * XChain VM Process Executor: worker termination outcome
 *
 * What a dispatched execution settles to when its worker dies. How a worker
 * died never says who killed it: a host out of memory and a contract that
 * aborts the engine raise the same signals. So the run is repeated once, on a
 * worker that first proves the host, and only a second loss after that proof
 * resolves the deterministic clamp below. Any other loss is a host fault, and
 * so is every loss of the deep stack worker, which is never repeated.
 ********************************************************************/
// @ts-nocheck

const { HostFaultError } = require('../errors.js');

// Fatal signals a contract can raise in its own worker (V8 abort, native crash).
// Any other signal came from outside (OOM killer, a group SIGTERM): a host fault.
const SELF_INFLICTED_SIGNALS = new Set(['SIGABRT', 'SIGTRAP', 'SIGILL', 'SIGSEGV', 'SIGBUS', 'SIGFPE']);

// A non-zero exit or a SELF_INFLICTED_SIGNALS signal may be the contract aborting
// its worker. Exit 0 (the worker's disconnect handler) or an outside signal is not.
function isSelfInflicted(code, signal) {
    return signal ? SELF_INFLICTED_SIGNALS.has(signal) : (Number.isInteger(code) && code !== 0);
}

// Deterministic result for any non-gas host termination (crash / hang).
// gasUsed = ceiling matches the in-process timeout/OOM/stack clamp (errorResult's
// gasOverride in src/index/methods/error_results.js, fed by the gasTracker.ceiling
// clamps in src/index/runtime/classify_error.js) so the indexer's
// fee = gasUsed * GAS_PRICE is identical on every validator.
function hostTerminatedResult(gasCeiling, kind) {
    return {
        success:        false,
        error:          'out_of_resource: execution host terminated (' + kind + ')',
        gasUsed:        gasCeiling,
        returnValue:    null,
        stateChanges:   [],
        stateDeletes:   [],
        emittedActions: [],
        logs:           []
    };
}

// Settle or requeue a dispatched run whose worker is gone. contractMayHave is false when
// the loss came from outside the worker or the worker is the deep stack one; fault then
// names the loss. The clamp uses the entry's own ceiling: a nested (cross-contract) call
// is billed against its caller-funded reservation, never the config one.
function settleLostRun(queue, entry, contractMayHave, kind, fault) {
    if (!contractMayHave)
        entry.reject(new HostFaultError(fault + ' (' + kind + ')'));
    else if (entry.hostProven)
        entry.resolve(hostTerminatedResult(entry.ceiling, kind));
    else if (entry.proveHost)
        entry.reject(new HostFaultError('executor worker lost while checking the host (' + kind + ')'));
    else
        queue.unshift({ id: entry.id, opts: entry.opts, resolve: entry.resolve, reject: entry.reject,
            timer: null, ceiling: entry.ceiling, proveHost: true });
}

module.exports = { isSelfInflicted, hostTerminatedResult, settleLostRun };
