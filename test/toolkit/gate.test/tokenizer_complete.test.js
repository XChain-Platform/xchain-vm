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
 * Toolkit gate parity for the tokenizer-complete consensus refusal.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const { runGate } = require('../../../src/toolkit/gate.js');

const PREFIX = 'var a, b, x;\nx = a ? {} : {} / 2;\n';
const CONTRACT = 'module.exports={meta:{name:"Tokenizer probe",' +
    'description:"Exercises tokenizer completeness"},default:function(){return "ok";}};';
const MESSAGE = 'unsupported syntax (ES2020 maximum): Unterminated regular expression (2:17)';

describe('Toolkit gate: tokenizer completeness', function () {
    it('blocks a valid contract whose bounded tokenizer stops before EOF', function () {
        const result = runGate(PREFIX + CONTRACT);
        const findings = result.errors.filter((e) => e.rule === 'unsupported-syntax');
        assert.strictEqual(result.ok, false);
        assert.strictEqual(findings.length, 1);
        assert.strictEqual(findings[0].message, MESSAGE);
        assert.strictEqual(result.advisories.some((e) => e.rule === 'unsupported-syntax'), false);
    });

    it('keeps the same contract clean without the tokenizer-stopping prefix', function () {
        const result = runGate(CONTRACT);
        assert.strictEqual(result.ok, true, JSON.stringify(result.errors));
        assert.strictEqual(result.errors.some((e) => e.rule === 'unsupported-syntax'), false);
    });
});
