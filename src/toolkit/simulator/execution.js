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

const { toContractJs } = require('../transpile.js');
const GasTracker = require('../../gas.js');
const { GUARD_GAS_CEILING, GUARD_METHOD, GUARD_PARAM_ORDER } = require('./constants.js');
const { isDeployInitStrictActive } = require('./manifest_gate.js');
const { transactionPaymentOptions } = require('./transaction_payment.js');
const { wireParams, callbackParams, paramsReshaped } = require('./wire_params.js');

function executionOptions(simulator, contract, index, method, params, opts, caller) {
    return Object.assign({
        code: contract.code,
        state: contract.state,
        method: method || 'default',
        params: Array.isArray(params) ? params : [],
        caller,
        contractAddress: contract.address,
        contractIndex: index,
        network: simulator.network,
        blockContext: {
            height: simulator.block.height,
            timestamp: simulator.block.timestamp,
            hash: simulator.block.hash
        },
        balances: simulator.balances,
        tokenInfo: simulator.tokenInfo,
        oracleData: simulator.oracle,
        crossChainData: simulator.crossChainData,
        attestationData: simulator.attestationDataByIndex.get(index) || simulator.attestationData,
        pollData: simulator.pollData,
        contractStakeData: simulator.contractStakeDataByIndex.get(index) || simulator.contractStakeData,
        // Identity fields use the VM defaults. Provider deadlines instead use
        // the simulator's registry-mirrored default unless this call overrides it.
        txHash: opts.txHash != null ? String(opts.txHash) : '',
        actionIndex: opts.actionIndex != null ? Number(opts.actionIndex) : null,
        rootActionIndex: opts.rootActionIndex != null ? opts.rootActionIndex : null,
        callPath: typeof opts.callPath === 'string' ? opts.callPath : '',
        callDepth: Number.isInteger(opts.callDepth) ? opts.callDepth : 0,
        providerDeadlines: opts.providerDeadlines !== undefined
            ? opts.providerDeadlines : simulator.providerDeadlines,
        providerRequestBytes: opts.providerRequestBytes !== undefined
            ? opts.providerRequestBytes : simulator.providerRequestBytes
    }, transactionPaymentOptions(simulator, opts));
}

module.exports = {
    /** Merge fields into the current block context ({ height, timestamp, hash }). */
    setBlock(partial) {
        Object.assign(this.block, partial || {});
        return this;
    },

    /**
     * Close the current block and open the next one, exactly like the indexer
     * between blocks: compiled contracts kept for the closed block are dropped.
     * @param {object} [o]
     * @param {number} [o.byTime=600] - seconds to advance the timestamp
     * @param {string} [o.hash]       - explicit next block hash
     */
    advanceBlock(o = {}) {
        if (this._blockOpen) this.vm.endBlock();
        this.block.height += 1;
        this.block.timestamp += (o.byTime != null ? Number(o.byTime) : 600);
        this.block.hash = o.hash || ('sim_block_' + String(this.block.height).padStart(16, '0'));
        this.vm.beginBlock();
        this._blockOpen = true;
        return this;
    },

    // ---- deploy / call ------------------------------------------------------

    /**
     * Register a contract (and optionally run its `initialize` constructor).
     * @param {string} code - contract source (JS, or TS if opts.filename is *.ts)
     * @param {object} [opts]
     * @param {number} [opts.contractIndex] - explicit index (default auto)
     * @param {string} [opts.contractAddress] - explicit address (default C:{coin}:{i})
     * @param {object} [opts.state] - initial state k/v
     * @param {string} [opts.filename] - drives TS detection (.ts -> type-strip)
     * @param {string[]} [opts.constructorParams] - the DEPLOY's CONSTRUCTOR_PARAMS.
     *        `initialize` runs when the chain would run it: under DEPLOY_INIT_STRICT
     *        whenever the contract exports it or params are non-empty, below that
     *        flag-day only when params are non-empty (an empty list counts as none).
     * @param {string} [opts.caller]
     * @returns {Promise<{contractIndex, contractAddress, initResult, deployGate}>}
     *          deployGate is the chain's deploy verdict over the size cap,
     *          validateSyntax, manifest + meta and, once those pass, the
     *          constructor: `{ valid: true }` or `{ valid: false, error }`, or
     *          `valid: null` when a leg could not run on this host. initResult is
     *          null when no constructor ran. Advisory: a reject warns once and the
     *          contract is still registered (see deployGateVerdict, manifestGate).
     */
    async deploy(code, opts = {}) {
        const src = toContractJs(code, opts.filename || '');
        const index = (opts.contractIndex != null) ? Number(opts.contractIndex) : this._nextIndex;
        if (index >= this._nextIndex) this._nextIndex = index + 1;
        const address = opts.contractAddress || ('C:' + this.coin + ':' + index);
        let deployGate = this.deployGateVerdict(src);
        let hasInitialize = false;
        if (deployGate.valid === true) ({ verdict: deployGate, hasInitialize } = await this.manifestGate(src, address));
        if (deployGate.valid !== true) this.warnDeployGate(deployGate);

        this.contracts.set(index, {
            code: src,
            address,
            state: Object.assign(Object.create(null), opts.state || {})
        });

        const initResult = await this.runDeployConstructor(index, opts, hasInitialize);
        deployGate = this.constructorGateVerdict(deployGate, initResult);
        return { contractIndex: index, contractAddress: address, initResult, deployGate };
    },

    /**
     * Run `initialize` exactly when the indexer's planConstructor would. The chain's
     * CONSTRUCTOR_PARAMS is one pipe-joined string tested for truthiness, and a run
     * with none passes zero args, never a single empty one.
     * @returns {Promise<?object>} the constructor's execute() result, or null when it does not run
     */
    async runDeployConstructor(index, opts, hasInitialize) {
        const args = wireParams(opts.constructorParams);
        const strict = isDeployInitStrictActive(this.network, this.block.timestamp);
        if (!(strict ? (hasInitialize || args.length > 0) : args.length > 0)) return null;
        return this.execute(index, 'initialize', args,
            { caller: opts.caller }, {
                attestationData: null, contractStakeData: null, omitTransactionPayment: true
            });
    },

    /**
     * Fold a failed constructor into the deploy verdict with the indexer's exact
     * status. Only a passing verdict is replaced, because the chain never runs the
     * constructor once an earlier leg rejected, so that rejection is the one it records.
     */
    constructorGateVerdict(deployGate, initResult) {
        if (deployGate.valid !== true || !initResult || initResult.success === true) return deployGate;
        const verdict = { valid: false, error: 'invalid: constructor failed: ' + initResult.error };
        this.warnDeployGate(verdict);
        return verdict;
    },

    /**
     * Execute a method on a deployed contract against its persisted state.
     * @param {number} contractIndex
     * @param {string} [method='default']
     * @param {string[]} [params=[]] - delivered as the chain delivers a user
     *        EXECUTE's arguments: joined with '|' and split back (see wireParams).
     *        With opts.callback they are delivered as a framework-injected callback's
     *        arguments instead (see callbackParams).
     * @param {object} [opts]
     * @param {string} [opts.caller]
     * @param {boolean} [opts.callback] - the method is one the framework calls back
     *        (an ATTEST response or expiry, or a binding VOTE). Use callXcallCallback
     *        for an XCALL result or expiry. From CALLBACK_ARGS_EXACT on, callback
     *        arguments keep a '|' inside one element whole.
     * @param {number} [opts.gasLimit] - positive integer below gasCeiling, otherwise gasCeiling applies
     * @param {string} [opts.txHash]   - identity pass-throughs. Forwarded
     * @param {number} [opts.actionIndex]       verbatim; the VM does its own
     * @param {string|number} [opts.rootActionIndex]  normalization. Supply them
     * @param {string} [opts.callPath]          to make a derived request_id /
     * @param {number} [opts.callDepth]         call_id match a real one.
     * @param {object|null} [opts.providerDeadlines] - per-call ATTEST provider deadline
     *        windows; defaults to the simulator's registry-mirrored map
     * @param {object|null} [opts.providerRequestBytes] - per-call ATTEST provider
     *        request byte limits; defaults to the simulator's registry-mirrored map
     * @param {object} [opts.transactionPayment] - deposits since this true source's prior
     *        execution of this contract in the transaction, scoped to this call
     * @returns {Promise<object>} the VM result with gasUsed capped to the settled ceiling;
     *          gasUsedRaw carries the uncapped value only when the cap applies.
     */
    async call(contractIndex, method = 'default', params = [], opts = {}) {
        const args = opts.callback
            ? callbackParams(params, this.network, this.block.timestamp)
            : wireParams(params);
        if (opts.callback && opts.gasLimit == null && !this._bareCallbackWarned) {
            this._bareCallbackWarned = true;
            console.warn(
                '[xchain-vm simulator] callback mode uses the top-level gas ceiling, matching ATTEST ' +
                'and binding-VOTE callbacks. Use callXcallCallback() for an XCALL result or expiry; ' +
                'it uses VM_XCALL_CALLBACK as the chain does.'
            );
        }
        this.warnIfParamsReshaped(params, args);
        return this.execute(contractIndex, method, args, opts, null);
    },

    /**
     * Warn once per simulator when the arguments a contract receives differ from the
     * ones the caller passed (a number became a string, a '|' split an element, an
     * empty string became no argument), so a local result is read against the wire form.
     */
    warnIfParamsReshaped(given, delivered) {
        if (this._paramsReshapedWarned || !paramsReshaped(given, delivered)) return;
        this._paramsReshapedWarned = true;
        console.warn(
            '[xchain-vm simulator] call params were reshaped to the arguments the chain delivers: ' +
            'strings, split on \'|\', an empty string meaning none. Pass strings without \'|\' to ' +
            'avoid it, or set opts.callback for a framework-injected callback method.'
        );
    },

    /**
     * Run a token's bound controller contract in the mode the indexer runs it,
     * mirroring runControllerGuard (xchain-indexer/src/actions/execute/index.js).
     *
     * Guard mode is a MODE, not a flag on call(), on purpose: under isGuard the
     * chain also passes attestationData null, callPath '' and a 5x smaller gas
     * ceiling. A raw flag lets an author set one of those four and simulate a
     * combination the chain never produces.
     *
     * @param {number} contractIndex
     * @param {object} action - { actionType, from, to, tick, amount, price,
     *        proceedsTick }; each is coerced to a string, absent becomes ''.
     * @param {object} [opts] - as call(), except attestationData is forced null
     *        and callPath is forced ''. gasLimit still overrides the ceiling.
     * @returns {Promise<object>} the VM result with gasUsed capped to the settled ceiling;
     *          gasUsedRaw carries the uncapped value only when the cap applies.
     */
    async callGuard(contractIndex, action = {}, opts = {}) {
        const params = GUARD_PARAM_ORDER.map((k) => {
            const v = action[k];
            return (v === undefined || v === null) ? '' : String(v);
        });
        return this.execute(contractIndex, GUARD_METHOD, params, opts, {
            isGuard: true,
            // A guard has no attestation-request surface (the gateway disables
            // attestation.request under isGuard), so the chain keeps its read
            // surface narrow by passing null here. Seeded responses are NOT
            // visible to a guard, and that is the point.
            attestationData: null,
            omitTransactionPayment: true,
            // A guard is a root execution for its own subtree.
            callPath: '',
            gasCeiling: (opts.gasLimit != null) ? Number(opts.gasLimit) : GUARD_GAS_CEILING
        });
    },

    /**
     * Run an XCALL result or expiry callback in the mode used by the indexer.
     * The chain pins VM_XCALL_CALLBACK, call depth zero and the originating
     * call's hop count. Params are the fixed outcome tuple followed by the
     * callback params, in the order delivered by the chain.
     * @param {number} contractIndex
     * @param {string} method
     * @param {string[]} [params=[]]
     * @param {object} [opts]
     * @param {number} [opts.crossHops=0]
     * @returns {Promise<object>}
     */
    async callXcallCallback(contractIndex, method, params = [], opts = {}) {
        const rawCeiling = this.gasSchedule.VM_XCALL_CALLBACK;
        const ceiling = parseInt(rawCeiling, 10);
        if (rawCeiling === undefined || rawCeiling === null || !Number.isInteger(ceiling) || ceiling <= 0
            || String(rawCeiling).trim() !== String(ceiling)) {
            throw new Error(
                'GAS_SCHEDULE.VM_XCALL_CALLBACK missing or invalid (expected a positive integer, got ' +
                JSON.stringify(rawCeiling) + ')'
            );
        }
        const args = callbackParams(params, this.network, this.block.timestamp);
        this.warnIfParamsReshaped(params, args);
        return this.execute(contractIndex, method, args, opts, {
            gasCeiling: opts.gasLimit != null ? Number(opts.gasLimit) : ceiling,
            callDepth: 0,
            crossHops: Number.isInteger(opts.crossHops) ? opts.crossHops : 0
        });
    },

    /**
     * Shared execute path for call() and pinned modes. `modeOverrides` is applied
     * LAST so a mode owns the keys it pins; everything else stays exactly as
     * call() has always built it.
     */
    async execute(contractIndex, method, params, opts, modeOverrides) {
        const index = Number(contractIndex);
        const contract = this.contracts.get(index);
        if (!contract) {
            throw new Error('no contract deployed at index ' + contractIndex);
        }
        const caller = opts.caller || this.defaultCaller;
        this.warnIfPreGate();
        this.warnIfPreHeightGate(contract.address);
        this.warnIfBalanceOutOfScope(caller, contract.address);

        const execOpts = executionOptions(this, contract, index, method, params, opts, caller);
        if (opts.gasLimit != null) execOpts.gasCeiling = Number(opts.gasLimit);
        if (modeOverrides) Object.assign(execOpts, modeOverrides);
        if (execOpts.omitTransactionPayment) {
            delete execOpts.transactionPayment;
            delete execOpts.omitTransactionPayment;
        }
        this.warnIfStakeOutOfScope(execOpts.contractStakeData, execOpts.attestationData);
        this.warnIfStakeShapeDiverges(execOpts.contractStakeData, execOpts.isGuard === true);

        const result = await this.vm.execute(execOpts);
        const ceiling = GasTracker.effectiveCeiling(execOpts.gasCeiling, this.vm.gasCeiling);
        if (result && Number.isFinite(result.gasUsed) && result.gasUsed > ceiling) {
            result.gasUsedRaw = result.gasUsed;
            result.gasUsed = ceiling;
        }

        // Commit committed state exactly as the indexer does. On failure the VM
        // returns empty change/delete arrays, so this is a no-op then (atomicity).
        if (result && result.success) {
            for (const change of (result.stateChanges || [])) {
                contract.state[change.key] = change.value;
            }
            for (const key of (result.stateDeletes || [])) {
                delete contract.state[key];
            }
        }
        return result;
    },

    // ---- inspection ---------------------------------------------------------

    /** Snapshot committed state as a no-prototype dictionary, matching the VM. */
    getState(contractIndex) {
        const c = this.contracts.get(Number(contractIndex));
        return c ? Object.assign(Object.create(null), c.state) : null;
    },

    /** Read one committed state value (or null). */
    getStateValue(contractIndex, key) {
        const c = this.contracts.get(Number(contractIndex));
        return (c && Object.prototype.hasOwnProperty.call(c.state, key)) ? c.state[key] : null;
    },

    /**
     * Close the open block and shut down the VM. Each execute() disposes its own
     * isolate, so the only durable resource is a subprocess-mode worker, which
     * shutdown() reaps. Call when done with the simulator.
     * @returns {Promise<void>}
     */
    async close() {
        if (this._blockOpen) {
            try { this.vm.endBlock(); } catch (e) { /* already closed */ }
            this._blockOpen = false;
        }
        if (typeof this.vm.shutdown === 'function') {
            try { await this.vm.shutdown(); } catch (e) { /* best-effort */ }
        }
    }
};
