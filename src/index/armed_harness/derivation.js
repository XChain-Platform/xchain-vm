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
 * XChain VM: armed harness derivation
 *
 * Builds an armed harness from HARNESS_SOURCE without moving any of its
 * lines. Contract code can read harness function source with String(fn), and
 * a host-built error's stack names a harness line and column, so the unarmed
 * harness never changes and every armed rule is derived from it here:
 *   - same-line edits: each `from` text matches the source exactly once and
 *     its replacement carries the same number of line breaks, so every source
 *     line keeps its number in the armed harness;
 *   - helper text inserted before the closing line.
 * Each edit is located in the unarmed source, never in partly edited text, so
 * the order rules are listed in cannot change what any of them matches. Two
 * edits that touch one source line, from the same rule or from two rules,
 * refuse at build time instead of silently overwriting each other.
 ********************************************************************/
// @ts-nocheck
'use strict';

const CLOSING = '})();\n';

const lineBreaks = (s) => s.split('\n').length - 1;

// Return the 0-based source line of a character offset: the line breaks before it.
function lineAt(source, offset) {
    let line = 0;
    for (let i = source.indexOf('\n'); i !== -1 && i < offset; i = source.indexOf('\n', i + 1)) line++;
    return line;
}

// Locate one rule's edits in the unarmed source. Each result carries the source span
// it replaces and the set of source lines that span covers.
function locateEdits(source, label, edits) {
    return edits.map(([from, to]) => {
        // Count every match only when a second one may exist; one search settles the rest.
        const start = source.indexOf(from);
        const hits = start < 0 ? 0 : source.indexOf(from, start + 1) < 0 ? 1 : source.split(from).length - 1;
        if (hits !== 1)
            throw new Error('xchain-vm: ' + label + ' harness edit matched ' + hits + ' times: ' + from.trim());
        if (lineBreaks(from) !== lineBreaks(to))
            throw new Error('xchain-vm: ' + label + ' harness edit moves lines: ' + from.trim());
        const first = lineAt(source, start);
        const lines = [];
        for (let l = first; l <= first + lineBreaks(from.replace(/\n$/, '')); l++) lines.push(l);
        return { label, start, end: start + from.length, to, lines };
    });
}

// Keep located edits per edit list. Locating reads only the source and the list, so a
// list located once in a source serves every rule combination that lists it.
const LOCATED = new WeakMap();

function locateOnce(source, label, edits) {
    const hit = LOCATED.get(edits);
    if (hit && hit.source === source && hit.label === label) return hit.located;
    const located = locateEdits(source, label, edits);
    LOCATED.set(edits, { source, label, located });
    return located;
}

// Locate every edit of an ordered list of rules, each { label, edits, helpers }. Throws
// when the rules cannot be combined, so locating alone proves that a combination derives.
function locateRules(source, rules) {
    if (!source.endsWith(CLOSING))
        throw new Error('xchain-vm: harness no longer ends with its closing line');
    const located = [];
    const owner = new Map();
    for (const rule of rules) {
        for (const edit of locateOnce(source, rule.label, rule.edits)) {
            for (const line of edit.lines) {
                if (owner.has(line))
                    throw new Error('xchain-vm: harness line ' + (line + 1) + ' is edited by both ' +
                        owner.get(line) + ' and ' + rule.label);
                owner.set(line, rule.label);
            }
            located.push(edit);
        }
    }
    return located;
}

// Derive the armed harness for an ordered list of rules. The helpers of every rule are
// inserted in list order before the closing line.
function deriveHarness(source, rules) {
    const located = locateRules(source, rules);
    // Rebuild the text in one pass in source order with each span replaced, copying
    // the harness once instead of once per edit; spans on disjoint lines never overlap.
    located.sort((a, b) => a.start - b.start);
    const pieces = [];
    let at = 0;
    for (const edit of located) {
        pieces.push(source.slice(at, edit.start), edit.to);
        at = edit.end;
    }
    pieces.push(source.slice(at));
    const out = pieces.join('');
    const helpers = rules.map((rule) => rule.helpers).join('');
    return out.slice(0, out.length - CLOSING.length) + helpers + CLOSING;
}

module.exports = { deriveHarness, locateRules };
