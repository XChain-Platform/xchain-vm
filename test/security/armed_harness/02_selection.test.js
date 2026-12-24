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
 * Harness selection: every combination of the harness activations derives a
 * harness that keeps each unarmed line at its number, the empty combination is
 * HARNESS_SOURCE itself, and testnet below its rule arms selects it.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const select = require('../../../src/index/armed_harness/select.js');
const { createVM, execute, XChainVM } = require('../../fuzz/helpers/harness.js');

describe('armed harness selection: per execution', function () {
    it('assigns the toString size meter its own selectable bit', function () {
        const rule = select.RULES.find(({ LABEL }) => LABEL === 'tostring size meter');
        assert.ok(rule);
        const bit = 1 << select.RULES.indexOf(rule);
        assert.strictEqual(select.harnessMask({ toStringSizeMeter: true }), bit);
    });

    it('selects network rules independently from the transaction payment rule', function () {
        const far = { blockContext: { height: 1e9, timestamp: 4102444800 } };
        const all = (1 << select.RULES.length) - 1;
        const paymentRule = select.RULES.find(({ LABEL }) => LABEL === 'transaction payment');
        const paymentBit = 1 << select.RULES.indexOf(paymentRule);
        const payableRule = select.RULES.find(({ LABEL }) => LABEL === 'payable address');
        const payableBit = 1 << select.RULES.indexOf(payableRule);
        const allocationBit = 1 << select.RULES.indexOf(select.RULES.find(({ LABEL }) => LABEL === 'allocation meter'));
        const withoutPayment = all ^ paymentBit;
        const mainnet = all ^ paymentBit ^ payableBit ^ allocationBit;
        assert.strictEqual(select.executionHarnessMask(Object.assign({ network: 'mainnet' }, far), 'BTC', 982199, true, true), mainnet, 'mainnet');
        assert.strictEqual(select.executionHarnessMask(Object.assign({ network: 'mainnet', transactionPayment: {} }, far), 'BTC', 982199, true, true), all ^ payableBit ^ allocationBit, 'mainnet payment');
        assert.strictEqual(select.executionHarnessMask(Object.assign({ network: 'mainnet' }, far), 'BTC', 982200, true, true), withoutPayment | select.NATIVE_DEPTH_RULES, 'mainnet at the release height');
        // Testnet below its v0.24.0 arms (BTC 156908, change instant 1792303200) still selects the unarmed harness.
        const preArm = { network: 'testnet', blockContext: { height: 156907, timestamp: 1792303199 } };
        assert.strictEqual(select.executionHarnessMask(preArm, 'BTC', 156907, false, false), 0, 'testnet');
        assert.strictEqual(select.executionHarnessMask(Object.assign({ network: 'regtest' }, far), 'BTC', 1e9, true, true), withoutPayment | select.NATIVE_DEPTH_RULES);
    });

    (XChainVM ? it : it.skip)('an unarmed execution compiles HARNESS_SOURCE and leaves the armed cache empty', async function () {
        this.timeout(60000);
        const vm = createVM();
        vm.beginBlock();
        try {
            const code = 'module.exports = function(xchain) { return 1; };';
            // Testnet below every harness rule's arm (BTC 156908, block time 1792303200).
            const ctx = { height: 156907, timestamp: 1790000000, hash: 'h' };
            const r = await execute(vm, code, { network: 'testnet', contractAddress: 'C:BTC:1', blockContext: ctx });
            assert.strictEqual(r.success, true, r.error);
            assert.ok(vm._harnessCachedData);
            assert.ok(!vm._armedHarnessCache || vm._armedHarnessCache.size === 0);
            await execute(vm, code, { network: 'regtest', contractAddress: 'C:BTC:1', blockContext: ctx });
            assert.strictEqual(vm._armedHarnessCache.size, 1);
        } finally {
            vm.endBlock();
        }
    });
});
