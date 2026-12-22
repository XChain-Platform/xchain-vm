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
 * Pinned consensus runtime: the engine the validator fleet agrees on.
 *
 * WHY THIS EXISTS
 * Some contract-observable values are produced by the JS engine, are NOT
 * spec-mandated, and have changed across engine versions:
 *   - native V8 error message TEXT (e.message / e.stack wording), e.g.
 *     "Cannot read property 'x' of undefined" became
 *     "Cannot read properties of undefined (reading 'x')" at V8 8.4;
 *   - ICU-backed collation / normalization / number+date formatting
 *     (Intl is stripped in the sandbox, but Unicode/CLDR data versions
 *     still govern any residual locale-sensitive primitive).
 * A contract can route such a value into HASHED state (state write, or a
 * returnValue the caller stores). Two validators on different V8/ICU builds
 * would then commit different bytes for the same contract → divergent
 * Merkle root → CHAIN FORK. These engine versions are therefore
 * consensus-critical and MUST freeze with the wire format (LAUNCH-PLAN
 * track 8/9).
 *
 * This is the deployment-side mitigation for the documented, not-in-VM-
 * fixable `e.message` residual (see
 * test/determinism/helpers/probe_error_message_determinism.js): you cannot
 * sanitize a value V8 sets internally, so you instead PIN the engine that
 * sets it and GATE every validator against the
 * pin. `checkConsensusRuntime()` powers that gate
 * (test/determinism/consensus_runtime_gate.test.js, in `ci`).
 *
 * RE-PINNING IS A CONSENSUS EVENT. Do not bump these to silence a failing
 * gate on a dev box running a different Node. Either run the canonical
 * runtime, or (if the fleet is deliberately upgrading its engine) re-pin
 * here AND regenerate the determinism manifests AND re-run
 * test/determinism/helpers/probe_wall_clock_calibration.js on the new engine,
 * updating the measured gas-ceiling burn figures wherever they are quoted
 * (src/consensus-wall-clock.js, the probe's DOCUMENTED_MS, the xchain-indexer
 * vmFailureStatus comment in src/utility/general.js), re-running xchain-indexer
 * bin/measure-batch-execute-cost.js for the exec-worst arm that grounds the
 * EXECUTE weight in src/actions/batch/limits.js, AND coordinate an
 * atomic fleet activation (a mixed-engine fleet can fork). The canonical runtime
 * below was confirmed BYTE-IDENTICAL on linux/arm64 and linux/amd64
 * (node:22-bookworm) on 2026-06-07, and the epoch-8 node.57 build again on
 * 2026-10-24 (golden manifest and the 150-case differential reference).
 *
 * PLATFORMS. Only glibc linux/amd64 and linux/arm64 are confirmed
 * byte-identical. checkConsensusRuntime() compares engine strings only and does
 * not detect libc, so a musl/Alpine or darwin host carrying the same strings
 * passes it; no host-derived value may ever select a consensus bound. A musl
 * host's 128KB thread stack makes native-recursive builtins overflow far
 * shallower than glibc, and its parity rests on three things holding:
 *   - __NR_DEPTH_LIMIT stays clamped to MAX_STACK_DEPTH_MUSL
 *     (index/runtime/isolate_globals.js, index/constants.js);
 *   - every native-recursive builtin goes through the iterative F-NR depth
 *     pre-check (index/runtime/harness_part_2.js), so a new or un-stripped
 *     native-recursive path that skips it diverges on musl silently;
 *   - the F-NR guard is active, which it is only at/after its block-time flag
 *     day (BINARY_ALLOC_GATE_BLOCK_TIME); blocks below it run the native sinks
 *     unguarded.
 * MAX_STACK_DEPTH_MUSL's comment says which musl onsets are measured. The only
 * automated musl coverage is the musl leg of the differential-fuzz workflow.
 ********************************************************************/
// @ts-nocheck

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

// The pinned set. KEYS are process.versions keys; VALUES are the exact
// strings the fleet runs. Only engine-level, consensus-affecting versions
// belong here (V8 + the ICU/Unicode/CLDR data that governs locale-sensitive
// primitives). The Node ABI ('modules') is pinned too: a different ABI means
// a different V8/ICU build and an incompatible isolated-vm binary.
const PINNED = Object.freeze({
    v8:      '12.4.254.21-node.57',
    icu:     '78.3',
    unicode: '17.0',
    cldr:    '48.0',
    modules: '127'
});

// Math-library consensus pin (item 4629). The mathjs BigNumber engine and its
// decimal.js backend determine every contract math root, so their versions and the
// configured precision are consensus-affecting. Pinned here and asserted by the
// determinism test so a dependency bump cannot ship without a coordinated
// CONSENSUS_VERSION change. Precision is the readonly mathjs library default: in mathjs 15
// the global config is readonly, so src/math.js cannot (and does not) set it; 64 is that
// default. decimal.js, the BigNumber backend that performs the precision-64 arithmetic and
// transcendentals, is pinned exactly via a package.json `overrides` entry (mathjs declares
// it with a caret range) and its installed version is asserted alongside mathjs's, so a
// lockfile re-resolve cannot float it while the guard stays green.
const MATH_PINNED = Object.freeze({
    mathjs:    '15.2.0',
    decimaljs: '10.4.3',
    precision: 64
});

// Limits of the exact contract arithmetic that src/math.js applies behind the
// MATH_EXACT_ARITH gate. They are kept apart from MATH_PINNED, whose recorded epoch
// digest covers the arithmetic every block runs.
const MATH_EXACT_PINNED = Object.freeze({
    precision: 528,
    maxOutputLength: 256,
    gasPerChar: 1
});

// AST-metering toolchain consensus pin (item 5012). meterCode() parses with acorn,
// walks with acorn-walk, and regenerates with astring; the number and placement of
// injected __gas() points (and therefore gasUsed, which feeds contract_hash and the
// fee debit) is a direct function of how these three libraries parse/traverse/emit
// the AST. They are exactly as consensus-affecting as the math backend, so they are
// pinned here and asserted against the installed versions by the determinism test,
// so a bump (manual or a lockfile re-resolve) cannot ship without a coordinated
// CONSENSUS_VERSION change. The golden manifest only catches a metering change for
// constructs its corpus exercises; this guard catches the toolchain itself.
const AST_TOOLCHAIN_PINNED = Object.freeze({
    acorn:     '8.16.0',
    acornWalk: '8.3.5',
    astring:   '1.9.0'
});

// Pin the sandbox addon: classifyError reads isolated-vm's own timeout/disposed text
// to pick the status and clamp gasUsed, so a bump is a CONSENSUS_VERSION event.
const RUNTIME_ADDON_PINNED = Object.freeze({
    isolatedVm: '6.2.0'
});

const DEPENDENCY_PINNED = Object.freeze({
    'isolated-vm': RUNTIME_ADDON_PINNED.isolatedVm,
    mathjs:       MATH_PINNED.mathjs,
    'decimal.js': MATH_PINNED.decimaljs,
    acorn:        AST_TOOLCHAIN_PINNED.acorn,
    'acorn-walk': AST_TOOLCHAIN_PINNED.acornWalk,
    astring:      AST_TOOLCHAIN_PINNED.astring
});

// The reference Node release the pin was taken from. Informational only:
// a different Node PATCH that carries the SAME v8/icu/unicode/cldr/modules
// is consensus-equivalent and intentionally NOT rejected. Recorded so the
// gate's failure message can name the canonical release to install.
const REFERENCE_NODE = 'v22.23.4';

// The declared consensus epoch. ONE number that covers the whole consensus
// surface frozen with the wire format (LAUNCH-PLAN track 8): this PINNED
// runtime, the indexer's GAS_SCHEDULE + GAS_PRICE, the status vocabulary below,
// AND the deploy-time/execution-time contract surface (the sandbox strip set
// in sandbox.js STRIPPED_GLOBAL_NAMES and the deploy validator's CONSENSUS_RULES
// in lint-core.js). Bumping it is a CONSENSUS EVENT and must accompany a new
// golden in both repos and (post-launch) a protocol_changes.js block-height
// activation. The indexer asserts the bundled VM's CONSENSUS_VERSION equals its
// expected value (test/unit/consensus/consensus_params.test/vm_coupling.test.js),
// and the VM determinism guard (test/determinism/consensus_params.test.js)
// freezes a digest of the strip set and CONSENSUS_RULES against THIS version,
// so a change to either
// surface cannot ship without bumping this epoch in lockstep.
//
// Epoch '2' froze the async/Promise contract surface: the sandbox strips the
// Promise global and the deploy validator rejects async/await/Promise
// (CONSENSUS_RULES 'banned-async'), both gated on a coordinated block-time
// flag-day (mainnet) so a from-genesis replay reproduces the historical
// accept-below/reject-above verdict.
//
// Epoch '3' adds the WebAssembly global to the sandbox strip set
// (STRIPPED_GLOBAL_NAMES) to close the unmetered native-execution /
// consensus-fork surface a wasm body (no __gas) re-opens. UNLIKE the epoch-2
// gates, this bundle is gated on a PER-COIN block-HEIGHT flag-day
// (index/runtime/activation_heights.js isPkg3SandboxActive /
// PKG3_SANDBOX_ACTIVATION), riding the ~961000 Cohort-B
// window, so below each coin's height WebAssembly is left in place and a
// from-genesis replay is byte-identical. The musl-safe recursion bound rides
// the same per-coin gate.
//
// Epoch '4' adds 'banned-rest' to the deploy validator's CONSENSUS_RULES:
// the destructuring-rest positions the allocator meter cannot charge by wrapping a
// source expression (parameter lists, rest nested inside another pattern, catch-clause
// rest, for-of/for-in heads). It is the deploy half of the REST_PATTERN_METER change,
// whose execution half charges the rest forms that DO have an addressable source. Gated
// on a coordinated block-TIME flag-day of its own (index/runtime/activations.js
// isRestPatternMeterActive /
// REST_PATTERN_METER_GATE_BLOCK_TIME, and the indexer's REST_PATTERN_METER twin), NOT on
// the contract-era instant, which is already in the past: below the flag-day the rule is
// dropped from the blocking set and no rest destructure is metered, so a from-genesis
// replay reproduces the historical accept-below/reject-above verdict and gasUsed.
//
// Epoch '5' adds the JSON.stringify value-hook resolver. At its dedicated
// block-time flag day, toJSON methods, replacer functions, and accessors are resolved
// once before deterministic depth checking and native serialization. Below the gate,
// the historical serializer path remains unchanged; hook-free values retain identical
// bytes and gas on both sides of the gate.
//
// Epoch '6' adds 'banned-with' to the deploy validator's CONSENSUS_RULES: a `with`
// statement is rejected, because a with-object can shadow the injected __gas meter
// callback and run a loop unmetered (test/security/with_gas_hijack.test.js). LIKE
// epoch 3 and UNLIKE the block-time gates of epochs 2, 4 and 5, it rides a PER-COIN
// block-HEIGHT flag-day of its own (index/lint_banned_with_heights.js
// LINT_BANNED_WITH_ACTIVATION / isLintBannedWithActive; the indexer's deploy lint reads
// its twin of the same map). Execute-time lint gets the bit as an explicit argument from
// index/runtime/exec_lint.js; always active on regtest, and a null threshold leaves that
// coin unarmed. Below each coin's height syntax.js drops the rule from the blocking
// set, so a from-genesis replay reproduces the historical accept-below/reject-above
// verdict.
//
// Epoch '7' adds the pre-parse 'nesting-depth' deploy rule. A non-recursive token
// scan rejects delimiter nesting above 64 before either JavaScript parser runs.
//
// Epoch '8' re-pins the engine to the Node 22.23.4 build (V8 12.4.254.21-node.57,
// ICU 78.3) so validators run the October 2026 Node security release. No contract
// rule or sandbox surface changes. The determinism golden manifest and the
// differential-fuzz reference were regenerated on the new engine and must stay
// byte-identical to the epoch-7 figures. The fleet still moves its engine in one
// atomic window, since the gate refuses a validator on the other build.
const CONSENSUS_VERSION = '8';

// The FROZEN status vocabulary. CONSENSUS_STATUS_TOKENS is the closed set the
// indexer may intern into index_statuses and hash into contract_hash
// (utility.vmFailureStatus). The whole resource-exhaustion family collapses to
// 'out_of_resource' (the gas-vs-wallclock fork fix); adding/splitting a token
// is a consensus change. STATUS_ERROR_PREFIXES documents the raw error prefixes
// the VM's classifyError (+ process_executor) can emit, which the indexer maps
// into the tokens above. The indexer's vm_status_error_prefix_coupling test locks
// every prefix to its consensus token.
// NOTE: 'out_of_gas' remains in STATUS_ERROR_PREFIXES as a raw prefix the VM
// can still emit; the indexer's vmFailureStatus normalises it to 'out_of_resource',
// but the parity gate still asserts the prefix exists here to lock that mapping.
const CONSENSUS_STATUS_TOKENS = Object.freeze(['reverted', 'out_of_resource', 'failed']);
const STATUS_ERROR_PREFIXES = Object.freeze([
    'revert', 'out_of_gas', 'timeout', 'out_of_memory', 'out_of_stack', 'out_of_resource', 'error'
]);

/**
 * Compare a process.versions-shaped object against the pinned consensus
 * runtime. Pure (no throw, no I/O) so callers decide how to react.
 *
 * @param {object} [versions=process.versions]
 * @returns {{ ok: boolean, mismatches: Array<{key:string, expected:string, actual:(string|undefined)}> }}
 */
function checkConsensusRuntime(versions) {
    const v = versions || process.versions;
    const mismatches = [];
    for (const key of Object.keys(PINNED)) {
        const actual = v[key];
        if (actual !== PINNED[key]) {
            mismatches.push({ key, expected: PINNED[key], actual });
        }
    }
    return { ok: mismatches.length === 0, mismatches };
}

/**
 * Human-readable explanation for a failed check, suitable for a gate
 * assertion message or an operator-facing warning.
 *
 * @param {{mismatches: Array<{key:string, expected:string, actual:string}>}} result
 * @returns {string}
 */
function describeMismatch(result) {
    if (!result || result.ok) return 'consensus runtime matches the pin';
    const lines = result.mismatches.map(m =>
        `  ${m.key}: running ${JSON.stringify(m.actual)} != pinned ${JSON.stringify(m.expected)}`);
    return (
        'CONSENSUS RUNTIME MISMATCH: this engine can produce different ' +
        'contract-observable bytes (V8 error text / ICU-backed primitives) ' +
        'than the rest of the fleet, which would FORK the chain:\n' +
        lines.join('\n') +
        `\nInstall the canonical runtime (${REFERENCE_NODE}, node:22-bookworm) ` +
        'or, if the fleet is deliberately upgrading, re-pin src/consensus-runtime.js ' +
        '+ regenerate the determinism manifests + re-run ' +
        'test/determinism/helpers/probe_wall_clock_calibration.js and update the measured ' +
        'gas-ceiling burn figures wherever they are quoted + coordinate an atomic fleet activation.'
    );
}

function installedPackageVersion(name, packageRequire = require) {
    try {
        return packageRequire(`${name}/package.json`).version;
    } catch (_) {
        try {
            let dir = path.dirname(packageRequire.resolve(name));
            while (true) {
                const manifest = path.join(dir, 'package.json');
                if (fs.existsSync(manifest)) {
                    const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
                    if (pkg.name === name) return pkg.version;
                }
                const parent = path.dirname(dir);
                if (parent === dir) return undefined;
                dir = parent;
            }
        } catch (_) {
            return undefined;
        }
    }
}

function installedConsensusDependencies() {
    const versions = {};
    for (const name of Object.keys(DEPENDENCY_PINNED)) {
        if (name !== 'decimal.js') versions[name] = installedPackageVersion(name);
    }
    try {
        const mathjsRequire = createRequire(require.resolve('mathjs'));
        versions['decimal.js'] = installedPackageVersion('decimal.js', mathjsRequire);
    } catch (_) {
        versions['decimal.js'] = undefined;
    }
    return versions;
}

/**
 * Compare the installed consensus-affecting packages against their pins.
 * An explicit versions object keeps mismatch handling independently testable.
 *
 * @param {object} [versions]
 * @returns {{ ok: boolean, mismatches: Array<{key:string, expected:string, actual:(string|undefined)}> }}
 */
function checkConsensusDependencies(versions) {
    const installed = versions || installedConsensusDependencies();
    const mismatches = [];
    for (const key of Object.keys(DEPENDENCY_PINNED)) {
        const actual = installed[key];
        if (actual !== DEPENDENCY_PINNED[key]) {
            mismatches.push({ key, expected: DEPENDENCY_PINNED[key], actual });
        }
    }
    return { ok: mismatches.length === 0, mismatches };
}

/**
 * Explain a failed dependency check for a validator startup gate.
 *
 * @param {{mismatches: Array<{key:string, expected:string, actual:(string|undefined)}>}} result
 * @returns {string}
 */
function describeDependencyMismatch(result) {
    if (!result || result.ok) return 'consensus dependencies match the pins';
    const lines = result.mismatches.map(m =>
        `  ${m.key}: installed ${JSON.stringify(m.actual)} != pinned ${JSON.stringify(m.expected)}`);
    return (
        'CONSENSUS DEPENDENCY MISMATCH: installed package versions can change ' +
        'contract execution or error classification and would FORK the chain:\n' +
        lines.join('\n') +
        '\nInstall the exact dependencies from package-lock.json before starting the validator.'
    );
}

module.exports = {
    PINNED, MATH_PINNED, MATH_EXACT_PINNED, AST_TOOLCHAIN_PINNED, RUNTIME_ADDON_PINNED, REFERENCE_NODE, CONSENSUS_VERSION,
    CONSENSUS_STATUS_TOKENS, STATUS_ERROR_PREFIXES,
    checkConsensusRuntime, describeMismatch, checkConsensusDependencies, describeDependencyMismatch
};
