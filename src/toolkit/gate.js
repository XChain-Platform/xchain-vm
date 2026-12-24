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
 * XChain VM Toolkit: Inline determinism gate + gas profiler
 *
 * Author-time feedback that runs the STATIC half of the deploy gate plus a
 * gas-budget estimate, with no isolated-vm dependency. Runs on any OS/CPU
 * (the acorn metering pass and the banned-API/float scanners are pure JS),
 * which is what lets `xchain-foundry lint` give millisecond feedback on a
 * developer's laptop where isolated-vm cannot dlopen.
 *
 * What this does NOT cover (needs the isolate, so it lives in the simulator
 * on Node-22/Linux): the V8 syntax compile. `runGate` therefore reports
 * "static-clean" after the bounded tokenizer reaches EOF and acorn accepts it;
 * a V8-only syntax error
 * (extremely rare, e.g. a duplicate strict-mode binding) still needs
 * `xchain-foundry simulate`.
 *
 * It is STRICTER than one deploy, on purpose: it runs every consensus lint rule
 * at full strength, including rules whose activation is scheduled (banned-rest at
 * REST_PATTERN_METER) or not yet armed (the optional-chain refinement). The chain
 * re-lints stored code at every execution against the rules active at that block,
 * so a contract that deploys today under a not-yet-active rule stops executing once
 * the rule activates. The exact deploy verdict for one network and block is the
 * simulator's deploy gate (simulator/gate_warnings.js deployGateVerdict).
 ********************************************************************/
// @ts-nocheck

const { lintSource, findFloatWarnings, CONSENSUS_RULES } = require('../lint-core.js');
const { tokenizerCompleteFinding } = require('../protocol/tokenizer_complete.js');
const { checkContractMeta, getExportedMeta, isValidMetaText } = require('./gate/meta_validation.js');
const { gatedStripWarnings } = require('./gate/gated_strip_warnings.js');
const { consensusMeterFindings } = require('./gate/consensus_meter_findings.js');

// Heuristic gas-budget estimate. Ported from xchain-sdk ContractUtils
// .suggestGasLimit (src/contract/utils.js): a coarse author-time budget, NOT a
// consensus figure. The real cost comes from `simulate` (result.gasUsed);
// this is the "before you even run it" hint.
function estimateGas(sourceCode) {
    const code = String(sourceCode);
    const bytes = Buffer.byteLength(code, 'utf8');

    const base = 50000;
    const perByte = bytes * 10;

    const loops = (code.match(/\b(for|while|do)\b/g) || []).length;
    const functions = (code.match(/\bfunction\b/g) || []).length;
    const emits = (code.match(/xchain\.emit\./g) || []).length;
    const stateOps = (code.match(/xchain\.state\./g) || []).length;

    // A C-style `for` header carries semicolons; for-in / for-of do not. The
    // metering transform charges both the loop body AND the update slot, so a
    // C-style for is billed ~2x/iteration; count it an extra time here.
    const forLoops = (code.match(/\bfor\s*\([^;{)]*;/g) || []).length;

    const complexity = ((loops + forLoops) * 20000) + (functions * 5000) +
        (emits * 5000) + (stateOps * 2000);

    let suggested = base + perByte + complexity;
    suggested = Math.ceil(suggested / 10000) * 10000;
    if (suggested > 1000000) suggested = 1000000;

    return {
        suggested,
        rationale: bytes + ' bytes, ' + functions + ' functions, ' +
            loops + ' loops (' + forLoops + ' indexed for, charged 2x/iteration), ' +
            emits + ' emit calls, ' + stateOps + ' state ops'
    };
}

/**
 * Run the static determinism gate + gas profiler over one contract source.
 * @param {string} code - contract source (already TS-stripped if authored in TS)
 * @returns {{ ok:boolean, errors:Array, advisories:Array, warnings:Array,
 *             gas:{suggested:number,rationale:string} }}
 *   ok         - true when there are zero blocking errors: the contract deploys and
 *                keeps executing under every consensus rule defined today
 *   errors     - blocking violations: every determinism rule (CONSENSUS_RULES) at full
 *                strength, the tokenizer-complete and meter refusals, the
 *                source and metered-size caps, and the contract-identity rule
 *                ('contract-meta'). A superset of what one DEPLOY rejects: a rule not
 *                yet active at deploy is still here, because the execute-time re-lint
 *                rejects every call once it activates
 *   advisories - non-blocking analyzer findings (crossCallable integrity, gas
 *                footguns) that never change the deploy verdict
 *   warnings   - float-literal warnings and other non-blocking notes
 *   gas        - heuristic budget estimate
 */
function runGate(code) {
    const lint = lintSource(code);
    const lintErrors = Array.isArray(lint.errors) ? lint.errors.slice() : [];
    const tokenizerFinding = typeof code === 'string' ? tokenizerCompleteFinding(code, true) : null;
    if (tokenizerFinding && !lintErrors.some((e) => e.rule === tokenizerFinding.rule)) {
        const preTokenizerRules = new Set(['code-size', 'nesting-depth', 'syntax-depth', 'regex-group-depth']);
        const firstAcornFinding = lintErrors.findIndex((e) => !preTokenizerRules.has(e.rule));
        lintErrors.splice(firstAcornFinding < 0 ? lintErrors.length : firstAcornFinding, 0, tokenizerFinding);
    }
    // The identity findings ride the same array as the lint's, so one filter
    // decides what blocks; 'contract-meta-undecidable' lands in advisories by
    // being outside DEPLOY_BLOCKING, like any other non-blocking finding.
    const allErrors = lintErrors.concat(consensusMeterFindings(code), checkContractMeta(code));

    // Block on every CONSENSUS_RULES entry regardless of its activation (the on-chain
    // validator drops a not-yet-active one at deploy, see syntax.js validateSyntax,
    // but the execute-time re-lint enforces it later) PLUS both meter refusals,
    // sourced from the execution meter itself, PLUS the source-size cap, which the
    // indexer enforces before validateSyntax. The contract identity rule joins them
    // because deploy/index.js rejects it after the manifest read once
    // CONTRACT_META_REQUIRED is active. analyzeContract's other findings remain
    // non-blocking advisories.
    const DEPLOY_BLOCKING = new Set([
        ...CONSENSUS_RULES,
        'allocation-syntax',
        'code-size',
        'metered-size',
        'contract-meta'
    ]);
    const errors = allErrors.filter((e) => DEPLOY_BLOCKING.has(e.rule));
    const advisories = allErrors.filter((e) => !DEPLOY_BLOCKING.has(e.rule));

    const warnings = Array.isArray(lint.warnings) ? lint.warnings.slice() : [];
    // Defensive: if a future lint-core stops folding float warnings in, keep them.
    if (warnings.length === 0) {
        try {
            for (const w of (findFloatWarnings(code) || [])) warnings.push(w);
        } catch (e) { /* unparseable; errors already captured it */ }
    }
    // Gated native surface strips are outside lint-core's stripped-global
    // advisory, so the gate adds its own non-blocking warnings for them.
    for (const w of gatedStripWarnings(code)) warnings.push(w);

    return {
        ok: errors.length === 0,
        errors,
        advisories,
        warnings,
        gas: estimateGas(code)
    };
}

module.exports = {
    runGate,
    estimateGas,
    // Exported for the toolkit's own tests and for callers that want the identity
    // read without the whole gate; the SDK keeps its own copy of this walk.
    getExportedMeta,
    isValidMetaText
};
