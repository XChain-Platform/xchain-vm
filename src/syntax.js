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
const { lintSource, nestingDepthFinding, syntaxDepthFinding, regexGroupDepthFinding, isHostStackOverflow, findFloatWarnings, findBannedMathCalls, findBannedLiterals, findBannedAsync, findBannedGenerator, findBannedWasm, findBannedRest, CONSENSUS_RULES, CONTRACT_ECMA_VERSION } = require('./lint-core.js');

// Decide whether a lint error blocks under the active consensus feature flags.
// Honor each gated rule before falling back to the consensus rule set.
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
        // Create the same bounded tokenizer used by the depth checks.
        const tokenizer = boundedTokenizer(code, enforceRegexGroupDepth);
        // Consume every token so an incomplete scan exposes its stopping error.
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
        // Create a disposable isolate for the engine-level syntax check.
        try {
            testIsolate = new ivm.Isolate({ memoryLimit: 8 });
        } catch (e) {
            throw new HostFaultError('syntax validation isolate unavailable: ' + e.message);
        }
        // Compile without running the contract so V8 can report syntax errors.
        try {
            testIsolate.compileScriptSync(code);
        } catch (e) {
            // Classify an enforced stack overflow with the bounded depth scans.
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
        // Dispose the temporary isolate even when compilation throws.
        try { if (testIsolate) testIsolate.dispose(); } catch (e) {}
    }
    return null;
}

// The non-recursive depth rules, run before any parser: delimiter nesting, then the
// syntax-depth bound over every construct the parsers and the metering pass recurse on.
function preParseFinding(code, nesting, syntaxDepth, regexGroupDepth) {
    // Check delimiter nesting before the broader syntax-depth bound.
    // Check syntax depth over every construct visited recursively downstream.
    // Check regex groups separately when syntax-depth enforcement is disabled.
    return (nesting && nestingDepthFinding(code, regexGroupDepth)) ||
        (syntaxDepth && syntaxDepthFinding(code, regexGroupDepth)) ||
        (regexGroupDepth && !syntaxDepth && regexGroupDepthFinding(code)) || null;
}

// Refuse a source the depth scans could not tokenize to its end.
// Quote only a tokenizer SyntaxError in the acorn parse refusal's words.
function tokenizerStopFinding(code, enforceRegexGroupDepth) {
    const stop = depthScanStop(code, enforceRegexGroupDepth);
    if (!(stop instanceof SyntaxError)) return null;
    return { valid: false, error: 'unsupported syntax (ES' + CONTRACT_ECMA_VERSION + ' maximum): ' + stop.message };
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

// Run bounded depth checks before invoking either full parser.
// Preserve a stopped V8 overflow until Acorn supplies the final verdict.
function preAcornFinding(code, nestingDepth, syntaxDepth, regexGroupDepth, tokenizerComplete) {
    // Reject the first enabled depth rule that reports a finding.
    const preParse = preParseFinding(code, nestingDepth, syntaxDepth, regexGroupDepth);
    if (preParse) return { verdict: { valid: false, error: preParse.message } };

    // Compile with V8 and retain only an overflow caused after an early stop.
    const syntaxError = checkV8Syntax(code, syntaxDepth, regexGroupDepth);
    if (syntaxError && !syntaxError.stoppedEarly) return { verdict: syntaxError };

    // Require the bounded tokenizer to reach EOF when that gate is enabled.
    if (tokenizerComplete) {
        const stopped = tokenizerStopFinding(code, regexGroupDepth);
        if (stopped) return { verdict: stopped };
    }
    return { syntaxError };
}

// Run Acorn-backed lint rules after all bounded pre-parse checks succeed.
// Return only the first consensus error enabled by the supplied flags.
function acornBlockingFinding(code, flags) {
    // Disable duplicate depth checks because the pre-parse stage ran them.
    const blocking = lintAcornRules(code, {
        hardened: flags.enforceLintHardening,
        globalAlias: flags.enforceLintGlobalAlias,
        optionalChain: flags.enforceLintOptionalChain,
        enforceLintNestingDepth: false,
        enforceLintSyntaxDepth: false,
        enforceLintRegexGroupDepth: false,
        overflowIsHostFault: flags.enforceLintSyntaxDepth,
        destructure: flags.enforceLintDestructure
    }, flags.enforceLintRegexGroupDepth).errors.filter((error) => isBlockingConsensusError(error,
        flags.enforceBannedAsync, flags.enforceBannedGenerator, flags.enforceBannedWasm,
        flags.enforceBannedRest, flags.enforceBannedWith));
    return blocking.length > 0 ? { valid: false, error: blocking[0].message } : null;
}

// Validate deploy syntax in pre-parse, V8, tokenizer, and acorn order.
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
    const enforceLintTokenizerComplete = !opts || opts.enforceLintTokenizerComplete !== false;

    const initial = preAcornFinding(code, enforceLintNestingDepth, enforceLintSyntaxDepth,
        enforceLintRegexGroupDepth, enforceLintTokenizerComplete);
    if (initial.verdict) return initial.verdict;

    const blocking = acornBlockingFinding(code, { enforceLintHardening, enforceLintGlobalAlias,
        enforceLintOptionalChain, enforceLintSyntaxDepth, enforceLintDestructure,
        enforceLintRegexGroupDepth, enforceBannedAsync, enforceBannedGenerator,
        enforceBannedWasm, enforceBannedRest, enforceBannedWith });
    if (blocking) return blocking;

    rethrowStoppedEarly(initial.syntaxError);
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
