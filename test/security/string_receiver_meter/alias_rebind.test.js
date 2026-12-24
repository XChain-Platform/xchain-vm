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
 * Metered String and Number aliases after the receiver meter gate.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const { createVM, execute, XChainVM } = require('../../fuzz/helpers/harness.js');
const { sourceGas } = require('../../../src/metering/source_price.js');

const LENGTH = 120000;
const WALL_MS = 30000;
const FIXED_ALIAS_GAS = 100000;
const REGTEST = {
    method: 'default',
    network: 'regtest',
    blockContext: { height: 100, timestamp: 4000000000, hash: 'abc123' },
};
const BUILD = `var s=String(5).repeat(${LENGTH});`;
const wrap = (body) => `module.exports=function(){${BUILD}${body};return 1;};`;

(XChainVM ? describe : describe.skip)('String and Number aliases after the receiver meter gate', function () {
    this.timeout(60000);

    async function run(body) {
        const vm = createVM({ gasCeiling: 10000000, maxCpuTimeMs: WALL_MS });
        vm.beginBlock();
        try {
            return await execute(vm, wrap(body), REGTEST);
        } finally { if (vm.endBlock) vm.endBlock(); }
    }

    for (const [alias, canonical] of [
        ['s.trimLeft()', 's.trimStart()'],
        ['s.trimRight()', 's.trimEnd()'],
    ]) {
        it(`${alias} adds the fixed charge to its canonical trim`, async function () {
            const aliasResult = await run(alias);
            const canonicalResult = await run(canonical);
            assert.strictEqual(aliasResult.success, true, aliasResult.error);
            assert.strictEqual(canonicalResult.success, true, canonicalResult.error);
            assert.strictEqual(aliasResult.gasUsed - canonicalResult.gasUsed, FIXED_ALIAS_GAS,
                `${alias}: ${aliasResult.gasUsed} vs ${canonical}: ${canonicalResult.gasUsed}`);
        });
    }

    for (const [alias, canonical] of [
        ['Number.parseInt(s,10)', 'parseInt(s,10)'],
        ['Number.parseFloat(s)', 'parseFloat(s)'],
    ]) {
        it(`${alias} has the canonical metered charge`, async function () {
            const aliasResult = await run(alias);
            const canonicalResult = await run(canonical);
            assert.strictEqual(aliasResult.success, true, aliasResult.error);
            assert.strictEqual(canonicalResult.success, true, canonicalResult.error);
            // Their sources differ in length, so each is read without the price of its own.
            assert.strictEqual(aliasResult.gasUsed - sourceGas(wrap(alias)), canonicalResult.gasUsed - sourceGas(wrap(canonical)),
                `${alias}: ${aliasResult.gasUsed} vs ${canonical}: ${canonicalResult.gasUsed}`);
        });
    }

    it('keeps trim aliases distinct and parse aliases canonical', async function () {
        const result = await run(`if(
            String.prototype.trimLeft===String.prototype.trimStart||
            String.prototype.trimRight===String.prototype.trimEnd||
            Number.parseInt!==parseInt||Number.parseFloat!==parseFloat
        )throw new Error('alias identity');`);
        assert.strictEqual(result.success, true, result.error);
    });
});
