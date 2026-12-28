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
 * XChain VM: which rule combinations a proof over the derived harness must read
 *
 * A rule that edits the derived harness text must match in every combination of the
 * armed harness rules. Reading every combination at load made each worker start slower
 * with every rule added. How a text matches depends only on the rules that write or
 * edit a line it covers, so combinations that agree on those rules match alike, and
 * one of them stands for all.
 *
 * Each text names an anchor, a part of one of its lines. A match holds its anchor, and
 * one harness line is written by one rule at most (helper text that would share its last
 * line with the next rule's is refused), so deriving each rule alone finds
 * every anchor any combination can hold. A rule is a deciding rule when it adds or
 * removes an anchor, or edits a source line a text around an anchor covers. Where that
 * does not settle it (a rule writes an anchor into a source line, or a text around an
 * anchor runs out of the helper text holding it), every combination is returned.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { deriveHarness, locateRules } = require('./derivation.js');

const breaks = (s) => s.split('\n').length - 1;

// The harness lines the lines of one text cover, for each anchor it can match at.
function spansOf(harnessLines, { text, anchor }) {
    const at = text.indexOf(anchor);
    if (at < 0) throw new Error('xchain-vm: a harness text does not hold its anchor: ' + anchor);
    const above = breaks(text.slice(0, at)), below = breaks(text.slice(at));
    const spans = [];
    harnessLines.forEach((line, i) => {
        for (let k = 1; k < line.split(anchor).length; k++) spans.push({ first: i - above, last: i + below });
    });
    return spans;
}

// Decide one rule: false when it cannot change how any text matches, true when it can,
// null when that takes more than the rule alone.
function decides(source, rule, texts) {
    if (rule.helpers !== '' && !rule.helpers.endsWith('\n'))
        throw new Error('xchain-vm: harness helper text does not end in a line break: ' + rule.label);
    const base = source.split('\n'), closing = base.length - 2;
    const alone = deriveHarness(source, [rule]).split('\n');
    const edited = new Set(locateRules(source, [rule]).flatMap((edit) => edit.lines));
    let deciding = false;
    for (const text of texts) {
        const before = spansOf(base, text);
        const after = spansOf(alone, text);
        for (const span of after) {
            const inSource = before.some((b) => b.first === span.first);
            if (!inSource && (span.first < closing || span.last >= alone.length - 2)) return null;
        }
        if (after.length !== before.length) deciding = true;
        for (const span of before)
            for (let line = span.first; line <= span.last; line++) if (edited.has(line)) deciding = true;
    }
    return deciding;
}

// Return one mask for each case the texts can match in. selector is select.js; texts
// are { text, anchor }.
function combinationsToProve(selector, source, texts) {
    const verdicts = new Map();
    let variants = 0;
    const verdictOf = (rule) => {
        if (!verdicts.has(rule.edits)) verdicts.set(rule.edits, new Map());
        const byHelpers = verdicts.get(rule.edits);
        if (!byHelpers.has(rule.helpers))
            byHelpers.set(rule.helpers, { id: ++variants, deciding: decides(source, rule, texts) });
        return byHelpers.get(rule.helpers);
    };
    const cases = new Map(), every = [];
    let settled = true;
    for (let mask = 0; mask < 1 << selector.RULES.length; mask++) {
        every.push(mask);
        const rules = selector.rulesFor(mask).map(verdictOf);
        if (rules.some((rule) => rule.deciding === null)) settled = false;
        const key = rules.filter((rule) => rule.deciding).map((rule) => rule.id).join('|');
        if (!cases.has(key)) cases.set(key, mask);
    }
    return settled ? [...cases.values()] : every;
}

module.exports = { combinationsToProve };
