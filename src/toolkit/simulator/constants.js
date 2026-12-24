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

const XChainVM = require('../../index.js');
const GasTracker = require('../../gas.js');

// Default simulated block time. Every block-TIME-keyed metering activation in
// the VM -- F3 binary-constructor and F3-globals metering, the O(n)-copy meter
// upgrades, math-output metering, the emission proto-strip, the non-finite gas
// clamp -- compares blockContext.timestamp against a *_GATE_BLOCK_TIME constant
// with NO network term, unlike the network-aware gates (async surface, lint
// hardening, state-key, Pkg-3 sandbox) that regtest activates from genesis. On
// mainnet the height-keyed gates are keyed on block HEIGHT per coin instead, which is
// what defaultBlockHeight() below derives (see HEIGHT_GATES). So
// `network: 'regtest'` does NOT turn these scalar meters on; only the block time
// does. (The network-keyed meters, such as the iter/Set/apply meter and gas-ceiling
// success, are the exception: regtest runs them from genesis, mainnet not yet.) A
// default below the newest flag-day meters under a rule set no live chain runs:
// measured on Node 22 / Linux, `new Uint8Array(100000)` costs 225 gas at the old
// 1700000000 default and 100228 gas at the flag-day.
//
// Read off the VM's own exported gate constants rather than retyping one. Two
// anchors come out of that list, and the distinction is the whole point:
//
//   LIVE (the default) is the newest gate that has ALREADY ELAPSED, so a default
//   simulation meters and deploy-validates under the rule set a live chain is
//   running at this moment.
//   SCHEDULED is the max over every ARMED gate, elapsed or not, so a future-dated
//   flag-day can be previewed on purpose.
//
// A single MAX cannot be both. A future-dated gate turns it into a preview of
// rules no chain runs yet: with REST_PATTERN_METER dated 2027-01-01, a MAX-seeded
// default mainnet simulation rejects top-level rest destructuring that mainnet
// accepts and charges size for rest copies mainnet does not charge, silently.
// The split keeps the property the MAX is there for (a newly dated flag day can
// never strand a simulation below an ACTIVE gate, because every elapsed gate is
// in the live max) and ends the silent early activation.
//
// Every activation compares with `>=`, so sitting exactly on a gate activates
// it. The literal fallback is the ratified 2.0.0 flag-day (2026-08-07 00:00:00
// UTC) and is reached only if the VM stops exporting the constants at all, or
// if no gate has elapsed yet.
// A gate at or above UNARMED_GATE_BLOCK_TIME is a placeholder awaiting its release
// cut (JSON_STRINGIFY_HOOK today), never a ratified flag day, so neither anchor sees it.
const UNARMED_GATE_BLOCK_TIME = 9999999999;
const isArmedGateTime = (t) => Number.isFinite(t) && t < UNARMED_GATE_BLOCK_TIME;
const GATE_BLOCK_TIMES = Object.keys(XChainVM)
    .filter((k) => /_GATE_BLOCK_TIME$/.test(k) && isArmedGateTime(XChainVM[k]))
    .map((k) => XChainVM[k]);
const GATE_FALLBACK_BLOCK_TIME = 1786060800;

// The sibling class of activations, keyed on block HEIGHT per coin rather than on
// block time: the Package-3 sandbox bundle, the execute-time source re-lint, the
// lint global-alias, optional-chain and destructure refinements, the banned-with
// lint, the syntax-depth bound, the BigInt surface strip, the gas-ceiling exhaustion
// settlement, the resource fault signal, the host error stack strip, the host-fault
// halt, the JSON.stringify re-entry rule and the native stack terminal rule all resolve
// `<COIN>:<network>` against a threshold map. Whether a gate is on from genesis is
// decided per gate by its own predicate, never per network (the optional-chain
// gate is genesis-on for regtest only and needs a threshold on testnet). A default
// of 1 below an armed threshold runs the PRE-activation rule set, which BTC:mainnet
// left behind at 961000 (~2026-08-04). Each entry names the exported map and the
// exported predicate, so the toolkit reads the consensus decision instead of
// restating it; test/toolkit/simulator_height_gates.test.js holds the table
// complete against the VM's exported `*_ACTIVATION` maps, own and inherited.
const HEIGHT_GATES = Object.freeze([
    { label: 'Pkg-3 sandbox',          map: 'PKG3_SANDBOX_ACTIVATION',        isActive: 'isPkg3SandboxActive' },
    { label: 'execute-time re-lint',   map: 'EXEC_LINT_ACTIVATION',           isActive: 'isExecLintActive' },
    { label: 'lint global-alias',      map: 'LINT_GLOBAL_ALIAS_ACTIVATION',   isActive: 'isLintGlobalAliasActive' },
    { label: 'lint optional-chain',    map: 'LINT_OPTIONAL_CHAIN_ACTIVATION', isActive: 'isLintOptionalChainActive' },
    { label: 'lint banned-with',       map: 'LINT_BANNED_WITH_ACTIVATION',    isActive: 'isLintBannedWithActive' },
    { label: 'lint destructure',       map: 'LINT_DESTRUCTURE_ACTIVATION',    isActive: 'isLintDestructureActive' },
    { label: 'lint syntax depth',      map: 'LINT_SYNTAX_DEPTH_ACTIVATION',   isActive: 'isLintSyntaxDepthActive' },
    { label: 'BigInt surface strip',   map: 'BIGINT_SURFACE_STRIP_ACTIVATION', isActive: 'isBigIntSurfaceStripActive' },
    { label: 'gas-ceiling exhaustion', map: 'GAS_CEILING_EXHAUSTED_ACTIVATION', isActive: 'isGasCeilingExhaustedActive' },
    { label: 'resource fault signal',  map: 'RESOURCE_FAULT_SIGNAL_ACTIVATION', isActive: 'isResourceFaultSignalActive' },
    { label: 'host error stack strip', map: 'HOST_ERROR_STACK_STRIP_ACTIVATION', isActive: 'isHostErrorStackStripActive' },
    { label: 'host-fault halt',        map: 'HOST_FAULT_HALT_ACTIVATION',       isActive: 'isHostFaultHaltActive' },
    { label: 'stringify re-entry',     map: 'JSON_STRINGIFY_REENTRY_ACTIVATION', isActive: 'isJsonStringifyReentryActive' },
    { label: 'native stack terminal',  map: 'NATIVE_STACK_TERMINAL_ACTIVATION', isActive: 'isNativeStackTerminalActive' },
    { label: 'static allocation meter', map: 'ALLOCATION_METER_ACTIVATION', isActive: 'isAllocationMeterActive' },
    { label: 'native depth', map: 'NATIVE_DEPTH_ACTIVATION', isActive: 'isNativeDepthActive' },
    { label: 'exact bounded math',       map: 'MATH_EXACT_ARITH_ACTIVATION', isActive: 'isMathExactArithActive' },
    { label: 'VM payable address',       map: 'VM_PAYABLE_ADDRESS_ACTIVATION', isActive: 'isVmPayableAddressActive' },
    { label: 'return oversize',          map: 'RETURN_OVERSIZE_ACTIVATION', isActive: 'isReturnOversizeActive' },
    { label: 'metered size limit',       map: 'METERED_SIZE_LIMIT_ACTIVATION', isActive: 'isMeteredSizeLimitActive' }
]);

// Gas ceiling a controller guard runs under. The indexer reads it from
// GAS_SCHEDULE.VM_GUARD_GAS_CEILING per coin (xchain-indexer/src/coins/BTC.js,
// DOGE.js, LTC.js all set 200000) and REFUSES to default it
// (utility.resolveGuardGasCeiling throws when it is missing), so there is no
// canonical value to import; this is a second home for that number and a
// deliberate one. A guard's real headroom is 5x smaller than the simulator's
// 1000000 default, which is the whole reason it is pinned here rather than
// left to the author. test/determinism/simulator_defaults_cross_repo.test.js
// compares this constant against GAS_SCHEDULE.VM_GUARD_GAS_CEILING in the
// sibling coin configs, so a coin-side re-pricing reddens this repo instead of
// leaving simulate quoting stale headroom; test/toolkit/simulator.test.js keeps
// a literal pin for a standalone clone with no sibling to read.
const GUARD_GAS_CEILING = 200000;

// Gas ceiling a top-level EXECUTE runs under on chain, mirrored because the indexer
// exports no requireable copy (actions/execute/index.js holds it module-private);
// test/determinism/simulator_gas_ceiling_cross_repo.test.js compares the two.
const DEFAULT_GAS_CEILING = 1000000;

// Per-provider ATTEST deadline windows mirrored from the indexer registry.
// test/determinism/simulator_defaults_cross_repo.test.js pins the two maps together.
const DEFAULT_PROVIDER_DEADLINES = Object.freeze({
    http_get: 100,
    llm: 20
});

// Per-provider ATTEST request byte limits mirrored from the indexer registry, pinned by
// test/determinism/simulator_gates.test/provider_request_bytes_cross_repo.test.js.
const DEFAULT_PROVIDER_REQUEST_BYTES = Object.freeze({
    http_get: 2048,
    llm: 8192
});

// Method name the indexer invokes on a token's bound controller contract
// (xchain-indexer/src/actions/execute/controller_guard.js GUARD_METHOD).
const GUARD_METHOD = 'guard';

// Positional, all-string guard inputs, in consensus order
// (xchain-indexer/src/actions/execute/controller_guard.js runControllerGuard). Named here so
// callGuard cannot drift from the order the chain actually passes.
const GUARD_PARAM_ORDER = Object.freeze([
    'actionType', 'from', 'to', 'tick', 'amount', 'price', 'proceedsTick'
]);

// Activation instants of CONTRACT_META_REQUIRED, the indexer's deploy rule that a
// contract export a conforming `meta`. The rule is an indexer registry row with no
// VM twin, so these are a deliberate second home for its flag times
// (xchain-indexer/src/protocol_changes/flag_times.js), compared against that file by
// test/determinism/simulator_manifest_gate_cross_repo.test.js. Mainnet and regtest are
// genesis-active; any network not named here resolves like mainnet.
const CONTRACT_META_REQUIRED_TIMES = Object.freeze({
    mainnet: 0,
    testnet: 1789257600,
    regtest: 0
});

// Heights at which the indexer's deploy lint turns on the delimiter-nesting rule (its
// VM_LINT_NESTING_DEPTH_ACTIVATION registry row, read by actions/deploy/lint.js). Mirrored
// because the VM exports no twin of that row. Mainnet and regtest are on from genesis;
// test/determinism/simulator_deploy_lint_cross_repo.test.js compares it to the row.
const LINT_NESTING_DEPTH_HEIGHTS = Object.freeze({
    'BTC:mainnet':  0,
    'LTC:mainnet':  0,
    'DOGE:mainnet': 0,
    'BTC:testnet':  156230,
    'LTC:testnet':  4912984,
    'DOGE:testnet': 67989993
});

// Heights at which the indexer exposes deposits made earlier in the same transaction.
// The VM has no copy of this registry row, so the determinism parity test pins this mirror.
const TRANSACTION_PAYMENT_HEIGHTS = Object.freeze({
    mainnet: 981500,
    'BTC:mainnet': 981500,
    'LTC:mainnet': 3235500,
    'DOGE:mainnet': 6512500,
    'BTC:testnet': 166800,
    'LTC:testnet': 5132500,
    'DOGE:testnet': 68166000,
    testnet: UNARMED_GATE_BLOCK_TIME,
    regtest: 0
});

// Mirror DEPLOY_INIT_STRICT, the indexer rule that a DEPLOY runs an exported `initialize` with or
// without params (constructor_run.js planConstructor). No VM twin exists, so the cross-repo manifest
// gate test pins these against the changes_3.js row; an unnamed network resolves like mainnet.
const DEPLOY_INIT_STRICT_TIMES = Object.freeze({
    mainnet: 1786060800,
    testnet: 0,
    regtest: 0
});

// Block-TIME gates keyed per NETWORK rather than by one scalar, so GATE_BLOCK_TIMES
// (scalar-only by design) never sees them. Each entry reads its instant off the
// source that decides it, never a retyped value; the live anchor folds in the
// configured network's elapsed entries. test/toolkit/simulator_network_block_time.test.js
// holds this table complete against the VM's exported and GasTracker network-keyed time maps.
const TIME_NETWORK_GATES = Object.freeze([
    { label: 'JSON.stringify value hooks', source: 'JSON_STRINGIFY_HOOK_ACTIVATION',
        resolve: (network) => XChainVM.jsonStringifyHookGateTime(network) },
    { label: 'CONTRACT_META_REQUIRED', source: 'CONTRACT_META_REQUIRED_TIMES',
        resolve: (network) => CONTRACT_META_REQUIRED_TIMES[
            Object.prototype.hasOwnProperty.call(CONTRACT_META_REQUIRED_TIMES, network) ? network : 'mainnet'] },
    { label: 'DEPLOY_INIT_STRICT', source: 'DEPLOY_INIT_STRICT_TIMES',
        resolve: (network) => DEPLOY_INIT_STRICT_TIMES[
            Object.prototype.hasOwnProperty.call(DEPLOY_INIT_STRICT_TIMES, network) ? network : 'mainnet'] },
    // Resolve exactly as isGasCeilingSuccessActive does: a network the map does not name is unarmed.
    { label: 'gas-ceiling success', source: 'GAS_CEILING_SUCCESS_ACTIVATION',
        resolve: (network) => (Object.hasOwn(GasTracker.GAS_CEILING_SUCCESS_ACTIVATION, network)
            ? GasTracker.GAS_CEILING_SUCCESS_ACTIVATION[network] : null) },
    // The iter/Set and apply-length meters switch on block time per network inside the
    // isolate; a network their map does not name is unarmed, as in their predicates.
    { label: 'iter/Set meter', source: 'ITER_SET_METER_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.ITER_SET_METER_ACTIVATION, network)
            ? XChainVM.ITER_SET_METER_ACTIVATION[network] : null) },
    { label: 'lint regex group depth', source: 'LINT_REGEX_GROUP_DEPTH_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.LINT_REGEX_GROUP_DEPTH_ACTIVATION, network)
            ? XChainVM.LINT_REGEX_GROUP_DEPTH_ACTIVATION[network] : null) },
    { label: 'lint tokenizer complete', source: 'LINT_TOKENIZER_COMPLETE_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.LINT_TOKENIZER_COMPLETE_ACTIVATION, network)
            ? XChainVM.LINT_TOKENIZER_COMPLETE_ACTIVATION[network] : null) },
    { label: 'apply-length meter', source: 'APPLY_LENGTH_METER_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.APPLY_LENGTH_METER_ACTIVATION, network)
            ? XChainVM.APPLY_LENGTH_METER_ACTIVATION[network] : null) },
    // Host-call bounds (cap before charge, cyclic TypeError, argument depth); resolved
    // like its predicate, so a network the map does not name is unarmed.
    { label: 'host-call bounds', source: 'HOST_CALL_BOUNDS_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.HOST_CALL_BOUNDS_ACTIVATION, network)
            ? XChainVM.HOST_CALL_BOUNDS_ACTIVATION[network] : null) },
    { label: 'gateway own-key', source: 'GATEWAY_OWN_KEY_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.GATEWAY_OWN_KEY_ACTIVATION, network)
            ? XChainVM.GATEWAY_OWN_KEY_ACTIVATION[network] : null) },
    { label: 'attest request bytes', source: 'ATTEST_REQUEST_BYTES_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.ATTEST_REQUEST_BYTES_ACTIVATION, network)
            ? XChainVM.ATTEST_REQUEST_BYTES_ACTIVATION[network] : null) },
    // Per-element meter (iterator helpers, set-like algebra, String.raw, object
    // spread and rest); a network the map does not name is unarmed.
    { label: 'per-element meter', source: 'PER_ELEMENT_METER_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.PER_ELEMENT_METER_ACTIVATION, network)
            ? XChainVM.PER_ELEMENT_METER_ACTIVATION[network] : null) },
    { label: 'string-receiver meter', source: 'STRING_RECEIVER_METER_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.STRING_RECEIVER_METER_ACTIVATION, network)
            ? XChainVM.STRING_RECEIVER_METER_ACTIVATION[network] : null) },
    { label: 'float surface strip', source: 'FLOAT_SURFACE_STRIP_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.FLOAT_SURFACE_STRIP_ACTIVATION, network)
            ? XChainVM.FLOAT_SURFACE_STRIP_ACTIVATION[network] : null) },
    { label: 'observable native-input meter', source: 'OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION, network)
            ? XChainVM.OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION[network] : null) },
    { label: 'parse argument meter', source: 'PARSE_ARGUMENT_METER_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.PARSE_ARGUMENT_METER_ACTIVATION, network)
            ? XChainVM.PARSE_ARGUMENT_METER_ACTIVATION[network] : null) },
    { label: 'string-result meter', source: 'STRING_RESULT_METER_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.STRING_RESULT_METER_ACTIVATION, network)
            ? XChainVM.STRING_RESULT_METER_ACTIVATION[network] : null) },
    { label: 'toString size meter', source: 'TOSTRING_SIZE_METER_ACTIVATION',
        resolve: (network) => XChainVM.toStringSizeMeterGateTime(network) },
    { label: 'ToNumber size meter', source: 'TONUMBER_SIZE_METER_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.TONUMBER_SIZE_METER_ACTIVATION, network)
            ? XChainVM.TONUMBER_SIZE_METER_ACTIVATION[network] : null) },
    // Storable state keys; a network the map does not name is unarmed, as in its predicate.
    { label: 'storable state keys', source: 'STATE_KEY_STORABLE_ACTIVATION',
        resolve: (network) => (Object.hasOwn(XChainVM.STATE_KEY_STORABLE_ACTIVATION, network)
            ? XChainVM.STATE_KEY_STORABLE_ACTIVATION[network] : null) }
]);

module.exports = {
    GATE_BLOCK_TIMES,
    GATE_FALLBACK_BLOCK_TIME,
    UNARMED_GATE_BLOCK_TIME,
    isArmedGateTime,
    HEIGHT_GATES,
    CONTRACT_META_REQUIRED_TIMES,
    LINT_NESTING_DEPTH_HEIGHTS,
    TRANSACTION_PAYMENT_HEIGHTS,
    DEPLOY_INIT_STRICT_TIMES,
    TIME_NETWORK_GATES,
    GUARD_GAS_CEILING,
    DEFAULT_GAS_CEILING,
    DEFAULT_PROVIDER_DEADLINES, DEFAULT_PROVIDER_REQUEST_BYTES,
    GUARD_METHOD,
    GUARD_PARAM_ORDER
};
