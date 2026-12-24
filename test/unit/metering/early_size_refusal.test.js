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
 * A source too long once metered is refused after one pass over it, and every
 * source still ends exactly as the whole metering would have ended it.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const acorn = require('acorn');
const G = require('../../helpers/metered_growth.js');
const { meterCode } = require('../../../src/metering.js');
const { generateWithFunctionSpans, refuseOversizeEarly } = require('../../../src/metering/function_source.js');
const { ALLOCATION_METERED_CHARS } = require('../../../src/metering/size_limit.js');

const RULES = { specEvalOrder: true, meterCallSpread: true, meterRestPattern: true, meterToNumber: true,
    nativeStackTerminal: true, meterAllocations: true, nativeDepth: true };
const REFUSED = { name: 'MeteredSizeError' };

// How often the source was parsed: once for each form of it the metering builds.
function passes(run) {
    const parse = acorn.parse;
    let count = 0;
    acorn.parse = function () { count++; return parse.apply(this, arguments); };
    try { run(); } finally { acorn.parse = parse; }
    return count;
}

describe('early refusal of an oversize metered text', function () {
    this.timeout(60000);

    it('refuses the longest sources after one pass, where a whole metering takes three', function () {
        const refuse = () => assert.throws(() => meterCode(G.FUNCTIONS_64K, { ...RULES, maxChars: ALLOCATION_METERED_CHARS }), REFUSED);
        assert.strictEqual(passes(refuse), 1);
        assert.strictEqual(passes(() => meterCode(G.wrap('a<b;'), { ...RULES, maxChars: ALLOCATION_METERED_CHARS })), 3);
    });

    it('never refuses a text the limit allows, and leaves one that only its kept function text takes past it to the final check', function () {
        const source = G.nested('function f(){', '}', 6, 'a<b;', 600);
        const whole = meterCode(source, RULES);
        assert.strictEqual(meterCode(source, { ...RULES, maxChars: whole.length }), whole);
        // One character less: nothing before the last step knows, so the caller's check on the result decides.
        let text;
        assert.strictEqual(passes(() => { text = meterCode(source, { ...RULES, maxChars: whole.length - 1 }); }), 3);
        assert.strictEqual(text, whole);
    });

    it('decides at the exact length of the first text', function () {
        const armed = generateWithFunctionSpans(acorn.parse(G.wrap('a;'.repeat(50)), { ecmaVersion: 2022 }));
        refuseOversizeEarly(armed, armed.source.length);
        refuseOversizeEarly(armed, undefined);
        assert.throws(() => refuseOversizeEarly(armed, armed.source.length - 1), REFUSED);
    });

    it('counts a class again inside every class around it', function () {
        const chars = (code) => generateWithFunctionSpans(acorn.parse(code, { ecmaVersion: 2022 })).classChars;
        const nest = (depth) => 'class A{m(){'.repeat(depth) + '}}'.repeat(depth);
        assert.strictEqual(chars('()=>1;'), 0);
        assert.ok(chars(nest(6)) > 5 * chars(nest(1)));
    });

    it('a class nest whose joined text passes the longest string keeps the error it always had', function () {
        const unit = 'x=>x=>x=>x=>x=>x=>x=>a;', open = 'class A{m(){'.repeat(30) + 'a instanceof b;';
        const source = G.wrap(open + unit.repeat(Math.floor((64000 - open.length) / unit.length)) + '}}'.repeat(30));
        const run = () => assert.throws(() => meterCode(source, { ...RULES, maxChars: ALLOCATION_METERED_CHARS }),
            { name: 'RangeError', message: 'Invalid string length' });
        assert.strictEqual(passes(run), 3);
    });
});
