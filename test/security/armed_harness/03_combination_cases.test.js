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
 * Harness selection: the load proof of the string-result edits reads one combination
 * per case. The edits still match in every combination, and a rule that breaks them in
 * some combination breaks them in one the proof reads.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const select = require('../../../src/index/armed_harness/select.js');
const { deriveHarness, locateRules } = require('../../../src/index/armed_harness/derivation.js');
const { combinationsToProve } = require('../../../src/index/armed_harness/combination_cases.js');
const { MATCHED_TEXTS, stringResultRules, proveStringResultRules } = require('../../../src/index/string_result_meter.js');

const BASE = select.harnessSourceFor(0);
const TOTAL = 1 << select.RULES.length;
const SLICES = 4;

function refuses(selector, mask) {
    const source = selector.deriveRules(mask);
    try { locateRules(source, stringResultRules(source)); } catch (e) { return true; }
    return false;
}

// A selector whose allocation meter rule is changed once per edit list and helper text.
function withChangedRule(change) {
    const built = new Map();
    const rulesFor = (mask) => select.rulesFor(mask).map((rule) => {
        if (rule.label !== 'allocation meter') return rule;
        if (!built.has(rule.edits)) built.set(rule.edits, change(rule));
        return built.get(rule.edits);
    });
    return { RULES: select.RULES, rulesFor, deriveRules: (mask) => deriveHarness(BASE, rulesFor(mask)) };
}

describe('armed harness selection: combination cases', function () {
    it('reads a handful of combinations, the unarmed harness among them', function () {
        const cases = combinationsToProve(select, BASE, MATCHED_TEXTS);
        assert.ok(cases.includes(0));
        assert.ok(cases.length <= 8, 'the load proof reads ' + cases.length + ' combinations');
    });

    it('names every text the string-result edits look for', function () {
        const named = new Set(MATCHED_TEXTS.map(({ text }) => text));
        for (const mask of combinationsToProve(select, BASE, MATCHED_TEXTS))
            for (const [from] of stringResultRules(select.deriveRules(mask))[0].edits) assert.ok(named.has(from), from);
    });

    for (let slice = 0; slice < SLICES; slice++) {
        it('the string-result edits match in every combination, part ' + (slice + 1) + ' of ' + SLICES, function () {
            for (let mask = slice; mask < TOTAL; mask += SLICES) assert.ok(!refuses(select, mask), 'mask ' + mask);
        });
    }

    for (const [name, change] of [
        ['repeats a matched text in its helpers', (rule) => ({ ...rule, helpers: rule.helpers + MATCHED_TEXTS[0].text + '\n' })],
        ['edits a line inside a matched text', (rule) => ({
            ...rule, edits: rule.edits.concat([['            var orig = String.prototype[name];\n            if (typeof orig !== \'function\') return;\n            __lockMethod(String.prototype, name, function() {\n                var r = orig.apply(this, arguments);\n                __allocGas(r.length);',
                '            var orig = String.prototype[name];\n\n\n\n']]),
        })],
    ]) it('refuses a rule that ' + name, function () {
        const selector = withChangedRule(change);
        const cases = combinationsToProve(selector, BASE, MATCHED_TEXTS);
        assert.ok(cases.length < 64, 'cases ' + cases.length);
        assert.ok(cases.some((mask) => refuses(selector, mask)));
    });
});

describe('armed harness selection: what the load proof tells apart and refuses', function () {
    it('reads both of two variants of one rule that differ in edits and in helpers', function () {
        // The per-element rule has its own edit list beside host-call bounds and its own helper
        // text beside the native input rule. Only the variant beside both breaks a matched text.
        const bit = (label) => 1 << select.RULES.findIndex(({ LABEL }) => LABEL === label);
        const bounds = bit('host-call bounds'), number = bit('observable native input meter');
        assert.ok(bounds > 0 && number > 0);
        const variants = new Map();
        const variant = (rule, inBounds, inNumber) => {
            const key = inBounds + '|' + inNumber, tail = !inNumber ? '' : inBounds ? MATCHED_TEXTS[0].text + '\n' : '\n';
            if (!variants.has(inBounds)) variants.set(inBounds, rule.edits.slice());
            if (!variants.has(key)) variants.set(key, { ...rule, edits: variants.get(inBounds), helpers: rule.helpers + tail });
            return variants.get(key);
        };
        const rulesFor = (mask) => select.rulesFor(mask).map((rule) => (rule.label !== 'per-element meter' ? rule :
            variant(rule, (mask & bounds) !== 0, (mask & number) !== 0)));
        const selector = { RULES: select.RULES, rulesFor, deriveRules: (mask) => deriveHarness(BASE, rulesFor(mask)) };
        assert.ok(combinationsToProve(selector, BASE, MATCHED_TEXTS).some((mask) => refuses(selector, mask)));
    });

    it('refuses an edit that looks for a text the load proof does not list', function () {
        const source = select.deriveRules(0), listed = stringResultRules(source);
        assert.doesNotThrow(() => proveStringResultRules(source, listed));
        const unlisted = [{ ...listed[0], edits: listed[0].edits.concat([['    var __allocGas', '']]) }];
        assert.throws(() => proveStringResultRules(source, unlisted), /does not list/);
    });

    it('refuses helper text that does not end in a line break', function () {
        const selector = withChangedRule((rule) => ({ ...rule, helpers: rule.helpers + '// open' }));
        assert.throws(() => combinationsToProve(selector, BASE, MATCHED_TEXTS), /line break: allocation meter/);
    });

    it('reads every combination when a rule writes a marked line into the source', function () {
        const [from, to] = select.RULES.find(({ LABEL }) => LABEL === 'allocation meter').EDITS[0];
        const selector = withChangedRule((rule) => ({
            ...rule, edits: rule.edits.map((edit) => (edit[0] === from ? [from, to + ' /* ' + MATCHED_TEXTS[0].anchor + ' */'] : edit)),
        }));
        assert.strictEqual(combinationsToProve(selector, BASE, MATCHED_TEXTS).length, TOTAL);
    });
});
