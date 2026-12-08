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
 * XChain VM: Syntax Validation
 *
 * Deploy-time validation: V8 syntax check (the only step needing
 * isolated-vm), then the acorn-coverable rules (metering pass, reserved
 * identifiers, banned Math.*, banned literals, and float warnings) which
 * live in the dependency-light, vendorable ./lint-core.js. Keeping the
 * rules in one place guarantees the deploy path and the SDK/CLI linter
 * never diverge.
 ********************************************************************/
// @ts-nocheck

const ivm = require('isolated-vm');
const { HostFaultError } = require('./errors.js');
const { boundedTokenizer } = require('./lint-core/regex_group_depth.js');
const { lintSource, nestingDepthFinding, syntaxDepthFinding, regexGroupDepthFinding, isHostStackOverflow, findFloatWarnings, findBannedMathCalls, findBannedLiterals, findBannedAsync, findBannedGenerator, findBannedWasm, findBannedRest, CONSENSUS_RULES } = require('./lint-core.js');

function isBlockingConsensusError(error, bannedAsync, bannedGenerator, bannedWasm, bannedRest, bannedWith) {
    if (error.rule === 'banned-async' && !bannedAsync) return false;
    if (error.rule === 'banned-generator' && !bannedGenerator) return false;
    if (error.rule === 'banned-wasm' && !bannedWasm) return false;
    if (error.rule === 'banned-rest' && !bannedRest) return false;
    if (error.rule === 'banned-with' && !bannedWith) return false;
    return CONSENSUS_RULES.has(error.rule);
}

// Map only an independently confirmed over-bound regex when its activation is on.
// A source that parsed cannot reach this overflow-only branch, so its verdict cannot change.
function overflowRegexFinding(code, enforceRegexGroupDepth) {
    return enforceRegexGroupDepth ? regexGroupDepthFinding(code) : null;
}

// Return the tokenizer error that stopped the depth scans early and left the rest unbounded.
// A tokenizer overflow is not such a stop: it stays a host fault, so it returns null.
function depthScanStop(code, enforceRegexGroupDepth) {
    try {
        const tokenizer = boundedTokenizer(code, enforceRegexGroupDepth);
        for (;;) {
            if (tokenizer.getToken().type.label === 'eof') return null;
        }
    } catch (e) {
        return isHostStackOverflow(e) ? null : e;
    }
}

// With overflowIsHostFault a V8 stack overflow on a source the depth scans bounded is a
// HostFaultError. One they stopped early on returns a stoppedEarly marker instead: the
// caller may refuse it on an acorn verdict but must otherwise keep the halt.
function checkV8Syntax(code, overflowIsHostFault, enforceRegexGroupDepth) {
    let testIsolate;
    try {
        try {
            testIsolate = new ivm.Isolate({ memoryLimit: 8 });
        } catch (e) {
            throw new HostFaultError('syntax validation isolate unavailable: ' + e.message);
        }
        try {
            testIsolate.compileScriptSync(code);
        } catch (e) {
            if (overflowIsHostFault && isHostStackOverflow(e)) {
                const finding = overflowRegexFinding(code, enforceRegexGroupDepth);
                if (finding) return { valid: false, error: finding.message };
                if (depthScanStop(code, enforceRegexGroupDepth))
                    return { stoppedEarly: true, overflow: e.message };
                throw new HostFaultError('syntax validation stack overflow: ' + e.message);
            }
            return { valid: false, error: 'syntax error: ' + e.message };
        }
    } finally {
        try { if (testIsolate) testIsolate.dispose(); } catch (e) {}
    }
    return null;
}

// The non-recursive depth rules, run before any parser: delimiter nesting, then the
// syntax-depth bound over every construct the parsers and the metering pass recurse on.
function preParseFinding(code, nesting, syntaxDepth, regexGroupDepth) {
    return (nesting && nestingDepthFinding(code, regexGroupDepth)) ||
        (syntaxDepth && syntaxDepthFinding(code, regexGroupDepth)) ||
        (regexGroupDepth && !syntaxDepth && regexGroupDepthFinding(code)) || null;
}

// The acorn rules, with a host stack overflow surfaced as HostFaultError when
// opts.overflowIsHostFault is set (lintSource rethrows it from the parse step then).
function lintAcornRules(code, opts, enforceRegexGroupDepth) {
    try {
        return lintSource(code, opts);
    } catch (e) {
        if (opts.overflowIsHostFault && isHostStackOverflow(e)) {
            const finding = overflowRegexFinding(code, enforceRegexGroupDepth);
            if (finding) return { errors: [finding], warnings: [] };
            throw new HostFaultError('syntax validation stack overflow: ' + e.message);
        }
        throw e;
    }
}

/**
 * Validate contract code syntax before deployment. Runs a V8 syntax check
 * (the only step needing isolated-vm) then the acorn-coverable consensus rules
 * via lint-core.lintSource(); error messages are byte-identical to the
 * historical output, so the on-chain deploy verdict is unchanged.
 *
 * @param {string} code - Contract source code
 * @param {object} [opts]
 * @param {boolean} [opts.enforceBannedAsync=true] - whether the 'banned-async'
 *        rule (async/await/Promise) is deploy-blocking. CONSENSUS-GATED: the
 *        indexer passes the resolved VM_BANNED_ASYNC flag-day activation
 *        (actions/deploy/lint.js) so that BELOW the flag day an async/Promise DEPLOY resolves
 *        exactly as it did pre-activation (accepted), and a from-genesis replay
 *        reproduces the historical verdict. Defaults to true so author-facing
 *        callers (the SDK/CLI linter, unit tests) always see the rule.
 * @param {boolean} [opts.enforceLintHardening=true] - whether the
 *        VM_LINT_HARDENING rule set (exponentiation ban, reserved control
 *        bindings, SAFE_MATH complement, dynamic import(), shorthand
 *        { Promise }, shadowed-local Promise relaxation) applies. CONSENSUS-
 *        GATED identically to enforceBannedAsync: the indexer passes the
 *        resolved VM_LINT_HARDENING activation (actions/deploy/lint.js) so a from-genesis
 *        replay reproduces historical verdicts. Defaults to true.
 * @param {boolean} [opts.enforceLintGlobalAlias=true] - whether the
 *        LINT_GLOBAL_ALIAS refinement applies: sloppy-mode `this` and the
 *        `globalThis.globalThis...` self-reference chain count as the global
 *        object for the banned-async, banned-wasm and banned-math rules.
 *        CONSENSUS-GATED on
 *        its OWN per-coin block-HEIGHT epoch rather than VM_LINT_HARDENING's,
 *        because that gate is already open on every network and riding it would
 *        retroactively reject contracts the chain already accepted. The indexer
 *        passes the resolved activation (actions/deploy/lint.js). Defaults to true.
 * @param {boolean} [opts.enforceLintOptionalChain=true] - whether the xchain-vm
 *        LINT_OPTIONAL_CHAIN_ACTIVATION refinement applies. The indexer passes
 *        vm_lint_optional_chain_heights.VM_LINT_OPTIONAL_CHAIN_ACTIVATION.
 *        Defaults to true.
 * @param {boolean} [opts.enforceLintDestructure=true] - whether the
 *        lint-destructure refinement applies. Defaults to true.
 * @param {boolean} [opts.enforceBannedGenerator=true] - whether the
 *        'banned-generator' rule (function*, generator methods, yield) is
 *        deploy-blocking. CONSENSUS-GATED identically to enforceBannedAsync, but
 *        on the Pkg 3 per-coin block-HEIGHT flag-day (not a block-time gate): the
 *        indexer passes the resolved activation (actions/deploy/lint.js) so BELOW the height a
 *        generator DEPLOY resolves exactly as it did pre-activation (accepted)
 *        and a from-genesis replay reproduces the historical verdict. Defaults to
 *        true so author-facing callers (SDK/CLI linter, unit tests) always see it.
 * @param {boolean} [opts.enforceBannedRest=true] - whether the 'banned-rest' rule (a
 *        destructuring rest in a position the allocator meter cannot charge: a
 *        parameter list, nested inside another pattern, a catch clause, or a
 *        for-of/for-in head) is deploy-blocking. CONSENSUS-GATED on the
 *        REST_PATTERN_METER block-time flag-day, the same gate that activates the
 *        metering rewrite for the rest forms that DO have an addressable source; the
 *        indexer passes the resolved activation (actions/deploy/lint.js) so BELOW the flag-day such
 *        a deploy resolves exactly as it did pre-activation (accepted) and a
 *        from-genesis replay reproduces the historical verdict. Defaults to true so
 *        author-facing callers (SDK/CLI linter, unit tests) always see it.
 * @param {boolean} [opts.enforceBannedWasm=true] - whether the 'banned-wasm' rule
 *        (a reference to the global WebAssembly) is deploy-blocking. The deploy
 *        half of the Pkg 3 WebAssembly strip, CONSENSUS-GATED identically to
 *        enforceBannedGenerator on the same per-coin height flag-day. Defaults to
 *        true.
 * @param {boolean} [opts.enforceBannedWith=true] - whether the 'banned-with' rule
 *        is deploy-blocking. CONSENSUS-GATED on its own per-coin block-height
 *        activation. Defaults to true for author-facing callers.
 * @param {boolean} [opts.enforceLintNestingDepth=true] - whether the pre-parse
 *        nesting-depth rule is deploy-blocking. Defaults to true.
 * @param {boolean} [opts.enforceLintSyntaxDepth=true] - the syntax-depth activation
 *        (index/lint_syntax_depth_heights.js). When set: the delimiter rule applies
 *        whatever enforceLintNestingDepth says, so deploy is as strict as the
 *        execute-time lint; a source over MAX_SYNTAX_DEPTH is refused before any
 *        recursive pass; and a host stack overflow in any later pass throws
 *        HostFaultError instead of becoming a verdict. CONSENSUS-GATED on its own
 *        per-coin block-height activation. Defaults to true for author-facing callers.
 * @param {boolean} [opts.enforceLintRegexGroupDepth=true] - whether a regex literal
 *        nested past MAX_REGEX_GROUP_DEPTH is refused before recursive parsing.
 *        CONSENSUS-GATED on its own block-time activation. Defaults to true for
 *        author-facing callers.
 * @returns {{ valid: boolean, error?: string }}
 * @throws {HostFaultError} when the V8 isolate cannot be SPAWNED on this host
 *         (code 'EXECUTOR_UNAVAILABLE'). Never a contract outcome: callers on
 *         the consensus path must halt and retry rather than record a verdict,
 *         and author-facing callers must report a machine fault rather than a
 *         source defect.
 */
function validateSyntax(code, opts) {
    const enforceBannedAsync     = !opts || opts.enforceBannedAsync !== false;
    const enforceLintHardening   = !opts || opts.enforceLintHardening !== false;
    const enforceLintGlobalAlias = !opts || opts.enforceLintGlobalAlias !== false;
    const enforceLintOptionalChain = !opts || opts.enforceLintOptionalChain !== false;
    const enforceBannedGenerator = !opts || opts.enforceBannedGenerator !== false;
    const enforceBannedWasm      = !opts || opts.enforceBannedWasm !== false;
    const enforceBannedRest      = !opts || opts.enforceBannedRest !== false;
    const enforceBannedWith      = !opts || opts.enforceBannedWith !== false;
    const enforceLintSyntaxDepth = !opts || opts.enforceLintSyntaxDepth !== false;
    const enforceLintRegexGroupDepth = !opts || opts.enforceLintRegexGroupDepth !== false;
    const enforceLintNestingDepth = enforceLintSyntaxDepth || !opts || opts.enforceLintNestingDepth !== false;
    const enforceLintDestructure = !opts || opts.enforceLintDestructure !== false;

    const preParse = preParseFinding(code, enforceLintNestingDepth, enforceLintSyntaxDepth,
        enforceLintRegexGroupDepth);
    if (preParse) return { valid: false, error: preParse.message };

    // 1. V8 syntax check (the only step that requires isolated-vm).
    //
    // Spawn and compile are caught SEPARATELY, and the split is load-bearing.
    // A compileScriptSync failure is a deterministic property of the source, so
    // it is a contract verdict. A failure to SPAWN the isolate (host memory
    // pressure, thread-creation failure, a native binding that loaded but
    // cannot create isolates) is a property of THIS machine. Reporting the host
    // fault as 'syntax error: ...' let actions/deploy/lint.js commit
    // 'invalid: CODE_ENCODING' for a contract every healthy peer accepts: a
    // validator-local, host-condition-induced ledger divergence, the same class
    // the actions/deploy/lint.js EXECUTOR_UNAVAILABLE throw exists to close for a VM that
    // failed to load at all. HostFaultError carries that code, which
    // faultGuard.rethrowIfInfraFault treats as an infra halt, so the block
    // rolls back and retries and NO verdict is written.
    const syntaxError = checkV8Syntax(code, enforceLintSyntaxDepth,
        enforceLintRegexGroupDepth);
    if (syntaxError && !syntaxError.stoppedEarly) return syntaxError;

    // 2-5. Acorn-coverable consensus rules. Block ONLY on consensus rules;
    // lintSource also returns Move-2 advisory findings, which must never change
    // the on-chain verdict. When a flag-day rule is not yet active, drop it from
    // the blocking set (pre-activation parity): banned-async on the block-time
    // async gate, banned-generator/banned-wasm on the Pkg 3 per-coin height gate,
    // banned-rest on the REST_PATTERN_METER block-time gate, banned-with on its
    // own per-coin height gate.
    const blocking = lintAcornRules(code, {
        hardened: enforceLintHardening,
        globalAlias: enforceLintGlobalAlias,
        optionalChain: enforceLintOptionalChain,
        enforceLintNestingDepth: false,
        enforceLintSyntaxDepth: false,
        enforceLintRegexGroupDepth: false,
        overflowIsHostFault: enforceLintSyntaxDepth,
        destructure: enforceLintDestructure
    }, enforceLintRegexGroupDepth).errors.filter((error) => isBlockingConsensusError(error, enforceBannedAsync,
        enforceBannedGenerator, enforceBannedWasm, enforceBannedRest, enforceBannedWith));
    if (blocking.length > 0)
        return { valid: false, error: blocking[0].message };

    rethrowStoppedEarly(syntaxError);
    return { valid: true };
}

// A compile overflow past an early tokenizer stop may only become an acorn refusal,
// never a pass: with no blocking finding it keeps its historical halt.
function rethrowStoppedEarly(syntaxError) {
    if (syntaxError) throw new HostFaultError('syntax validation stack overflow: ' + syntaxError.overflow);
}

/**
 * Scan contract code for patterns suggesting native float arithmetic.
 * Non-blocking warning; does not reject the contract.
 *
 * @param {string} code - Contract source code
 * @returns {string[]} Array of warning messages
 */
function checkFloatWarnings(code) {
    return findFloatWarnings(code).map((w) => w.message);
}

// findBannedMathCalls / findBannedLiterals moved to lint-core.js; re-exported
// here so existing callers of syntax.js keep working unchanged.
module.exports = { validateSyntax, checkFloatWarnings, findBannedMathCalls, findBannedLiterals, findBannedAsync, findBannedGenerator, findBannedWasm, findBannedRest };
