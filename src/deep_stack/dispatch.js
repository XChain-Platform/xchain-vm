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
 * Deep stack: dispatch
 *
 * Sends every execution under the native depth rule to a worker with the deep stack,
 * whatever mode the VM was made with. The worker starts at the first such execution.
 * Executions below the rule never come here.
 ********************************************************************/
'use strict';

const path = require('path');
const ProcessExecutor = require('../process-executor.js');
const { HostFaultError } = require('../errors.js');
const { HOST_FAULT_WALL_MS } = require('../consensus-wall-clock.js');
const { functionField } = require('../process_executor/opts_guard.js');

const WORKER_PATH = path.join(__dirname, 'worker.js');

// Workers kept for in-process VMs. Past this the longest unused idle one is closed.
const MAX_SHARED = 4;

class DeepStackExecutor extends ProcessExecutor {
    constructor(config) {
        // Every node must end a contract alike, and a lost worker proves nothing about
        // the contract it held, so a death or a hang halts the caller instead of settling.
        super(config, undefined, { workerPath: WORKER_PATH, deathIsHostFault: true, wallMs: HOST_FAULT_WALL_MS });
    }

    get idle() { return this._pending.size === 0 && this._queue.length === 0; }

    // An idle worker, a respawned one included, must not keep a finished program alive.
    holdOpen() {
        const child = this._child;
        if (!child) return;
        const verb = this.idle ? 'unref' : 'ref';
        child[verb]();
        if (child.channel) child.channel[verb]();
    }

    spawn() {
        super.spawn();
        this.holdOpen();
    }

    async execute(opts) {
        const field = functionField(opts);
        if (field) {
            throw new HostFaultError('executor input not serializable: ' + field +
                ' holds a function and cannot cross the worker channel; pass a plain snapshot');
        }
        const settled = super.execute(opts);
        this.holdOpen();
        try { return await settled; } finally { this.holdOpen(); }
    }
}

const configOf = (vm) => ({ gasSchedule: vm.gasSchedule, gasCeiling: vm.gasCeiling, limits: vm.limits });

// In-process VMs come and go by the hundred in tests and tools, so those of one
// configuration share a worker. It opens no block: a block only scopes
// the reuse of compiled data, which no run under this rule does.
const shared = new Map();
function sharedExecutor(vm) {
    const config = configOf(vm), key = JSON.stringify(config);
    const executor = shared.get(key) || new DeepStackExecutor(config);
    shared.delete(key);
    shared.set(key, executor);
    for (const [other, unused] of shared) {
        if (shared.size <= MAX_SHARED) break;
        if (unused === executor || !unused.idle) continue;
        shared.delete(other);
        unused.shutdown();
    }
    return executor;
}

// A subprocess VM owns its deep worker, in the block its own worker is in. It takes no
// second live-executor slot: a full cap would fail a block on something not a host fault.
function ownedExecutor(vm) {
    if (vm._executor._shuttingDown) return vm._executor;
    if (!vm._deep) {
        vm._deep = new DeepStackExecutor(configOf(vm));
        if (vm._executor._inBlock) vm._deep.beginBlock();
    }
    return vm._deep;
}

const executeDeep = (vm, opts) => (vm._executor ? ownedExecutor(vm) : sharedExecutor(vm)).execute(opts);

module.exports = { executeDeep, DeepStackExecutor, MAX_SHARED };
