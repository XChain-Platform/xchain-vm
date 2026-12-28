#!/usr/bin/env node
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
 * XChain VM: Contract Lint CLI (authoritative; Node 22)
 *
 * Runs the FULL deploy-time validation: validateSyntax (including the
 * isolated-vm V8 syntax compile) + checkFloatWarnings + the refusals of the
 * execution meter + the contract-identity (meta) check, over one or more
 * contract source files. This is a conservative preflight, NOT exact deploy
 * parity: lintFile below fails a file on every error-severity finding,
 * including the non-deploy-blocking crossCallable-not-array, and future /
 * mainnet-gated rules are enforced immediately, so the CLI can refuse source a
 * given chain, network and block would accept. It is a SUPERSET of the live
 * deploy gate with one stated gap: a meta the static read cannot judge (a
 * computed or factory export) only warns, and the chain can still reject the evaluated value. Use this as a
 * local pre-commit / CI gate, not as a claim that a CLI failure would fail a deploy.
 *
 *   node bin/lint.js <file...>     lint each file (shell globs expand first)
 *     --json                       machine-readable JSON report on stdout
 *
 *   exit 0  = all clean (warnings, if any, go to stderr)
 *   exit 1  = at least one file has a blocking error
 *   exit 2  = usage / no readable input files
 ********************************************************************/
// @ts-nocheck

const fs   = require('fs');
const path = require('path');

const { validateSyntax } = require('../src/syntax.js');
const { lintSource, CONSENSUS_RULES } = require('../src/lint-core.js');
const { checkContractMeta } = require('../src/toolkit/gate/meta_validation.js');
const { consensusMeterFindings } = require('../src/toolkit/gate/consensus_meter_findings.js');
// The 64 KiB deploy cap is not re-implemented here. It lives in
// lint-core's `code-size` rule, emitted FIRST and with the same message, so
// every linting surface (this CLI, the SDK pre-flight, any third-party
// lintSource caller) enforces it rather than only the one that remembered to.

function usage(msg) {
    if (msg) process.stderr.write('xchain-lint: ' + msg + '\n');
    process.stderr.write('usage: xchain-lint [--json] <file...>\n');
    process.exit(2);
}

// Expand any args containing glob metacharacters via fs.globSync when present
// (Node 22+); otherwise treat the arg as a literal path. Shells normally expand
// globs before we ever see them, so this is just a convenience fallback.
function expandArg(arg) {
    if (/[*?[\]]/.test(arg) && typeof fs.globSync === 'function') {
        try { return fs.globSync(arg); } catch (e) { return []; }
    }
    return [arg];
}

// Block on a provably absent or invalid meta, as the deploy gate does; an
// undecidable read only warns, since the chain evaluates meta at deploy.
function addMetaFindings(code, errors, warnings) {
    for (const f of checkContractMeta(code)) {
        if (f.rule === 'contract-meta') errors.push(f);
        else warnings.push(f);
    }
}

function lintFile(file) {
    let code;
    try {
        code = fs.readFileSync(file, 'utf8');
    } catch (e) {
        return { file, ok: false, readError: e.message, errors: [], warnings: [] };
    }

    // Authoritative deploy verdict (includes the V8 step-1 compile).
    // validateSyntax throws EXECUTOR_UNAVAILABLE when the V8 isolate cannot be
    // SPAWNED on this machine. That is a host fault, never a property of the
    // source, so report it as one instead of crashing the run or letting a
    // machine problem read as a contract defect.
    let verdict;
    try {
        verdict = validateSyntax(code);
    } catch (e) {
        if (e && e.code === 'EXECUTOR_UNAVAILABLE')
            return { file, ok: false, hostFault: e.message, errors: [], warnings: [] };
        throw e;
    }
    // Full structured view: every acorn-coverable rule + Move-2 advisories.
    const lint = lintSource(code);

    const errors = lint.errors.slice();
    // A V8-only step-1 failure (acorn parsed, but V8 rejected) won't appear in
    // lint-core's errors. Surface validateSyntax's message in that case.
    if (!verdict.valid && !errors.some((e) => CONSENSUS_RULES.has(e.rule)))
        errors.unshift({ rule: 'syntax', message: verdict.error, line: null, severity: 'error' });
    // What the meter refuses at any height, read from the meter as the static gate reads it.
    errors.push(...consensusMeterFindings(code));
    const warnings = lint.warnings.slice();
    addMetaFindings(code, errors, warnings);

    // The CLI is the author-facing gate: any error-severity finding fails the
    // file (exit 1), including the non-deploy-blocking crossCallable-not-array.
    return { file, ok: errors.length === 0, errors, warnings };
}

function main() {
    const argv = process.argv.slice(2);
    let json = false;
    const inputs = [];
    for (const a of argv) {
        if (a === '--json') json = true;
        else if (a === '-h' || a === '--help') usage();
        else if (a.startsWith('-')) usage('unknown flag: ' + a);
        else inputs.push(a);
    }
    if (inputs.length === 0) usage('no input files');

    // Fail CLOSED on any argument that expanded to nothing. A quoted glob whose
    // directory has since been renamed (or whose globSync threw) expands to [],
    // and the old whole-run `files.length === 0` guard only fired when EVERY
    // argument came back empty: with one surviving argument the stale pattern
    // vanished silently and the run still exited 0, weakening the documented
    // 'exit 0 = all clean' contract to 'the files that still exist are clean'.
    // A literal path is unaffected (expandArg returns [arg]) and still reports
    // through the read-error path at exit 1. Every miss is named, not just the
    // first, so one run fixes a CI script rather than one pattern per run.
    const files  = [];
    const missed = [];
    for (const arg of inputs) {
        const expanded = expandArg(arg);
        if (expanded.length === 0) missed.push(arg);
        for (const f of expanded) files.push(f);
    }
    if (missed.length > 0) usage('no files matched: ' + missed.join(', '));

    const results = files.map(lintFile);

    if (json) {
        process.stdout.write(JSON.stringify(results, null, 2) + '\n');
    } else {
        for (const r of results) {
            const rel = path.relative(process.cwd(), r.file) || r.file;
            if (r.readError) {
                process.stderr.write('✗ ' + rel + ': cannot read (' + r.readError + ')\n');
                continue;
            }
            if (r.hostFault) {
                process.stderr.write('✗ ' + rel + ': cannot run the syntax check on this machine (' +
                    r.hostFault + ')\n');
                continue;
            }
            if (r.ok && r.warnings.length === 0) {
                process.stdout.write('✓ ' + rel + '\n');
            } else if (r.ok) {
                process.stdout.write('✓ ' + rel + ' (' + r.warnings.length + ' warning' +
                    (r.warnings.length === 1 ? '' : 's') + ')\n');
            } else {
                process.stdout.write('✗ ' + rel + '\n');
            }
            for (const e of r.errors)
                process.stderr.write('    error [' + e.rule + ']: ' + e.message + '\n');
            for (const w of r.warnings)
                process.stderr.write('    warning [' + w.rule + ']: ' + w.message + '\n');
        }
    }

    const anyError = results.some((r) => r.readError || !r.ok);
    process.exit(anyError ? 1 : 0);
}

// CLI when executed directly; importable for tests (test/unit/lint-cli.test.js
// drives lintFile without spawning a process). main() still owns argv/exit.
if (require.main === module) main();
else module.exports = { lintFile, expandArg };
