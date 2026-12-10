// @ts-nocheck
//
// Copyright © 2025–2026 Dankest, LLC
// Based on XChain Platform by Dankest, LLC – https://dankest.llc
//
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// This file is part of XChain Platform. Licensed under the GNU Affero
// General Public License v3.0 or later; see LICENSE.md. A commercial
// license (without AGPL source-disclosure terms) is available -
// contact legal@dankest.llc.

const { assert, GAS_SCHEDULE, vmWorking, createVM, setupVM, execute } = require('./support/index_vm.js');

function registerTransactionPaymentAccessorTests() {
    it('should expose the calling transaction payment by tick', async function() {
        const result = await execute(vm,
            'module.exports = function(xchain) { return [xchain.getTransactionPayment("TEST"), xchain.getTransactionPayment("OTHER")]; };',
            { transactionPayment: { TEST: '110' } }
        );
        assert.deepStrictEqual(JSON.parse(result.returnValue), ['110', null]);
    });

    it('should omit the transaction payment accessor when the host omits the field', async function() {
        const result = await execute(vm,
            'module.exports = function(xchain) { return typeof xchain.getTransactionPayment; };',
            {}
        );
        assert.strictEqual(JSON.parse(result.returnValue), 'undefined');
    });

    it('should preserve execution parity when an unused payment context is supplied', async function() {
        const code = `module.exports = function(xchain) {
            xchain.state.set('key', 'value');
            xchain.emit.send({ destination: 'addr2', tick: 'TEST', quantity: '1' });
            return xchain.getBlockHeight();
        };`;
        const withoutPayment = await execute(vm, code, {});
        const withPayment = await execute(vm, code, { transactionPayment: {} });
        assert.strictEqual(withoutPayment.success, true, withoutPayment.error);
        assert.strictEqual(withPayment.success, true, withPayment.error);
        assert.strictEqual(withPayment.gasUsed, withoutPayment.gasUsed);
        assert.deepStrictEqual(withPayment.stateChanges, withoutPayment.stateChanges);
        assert.deepStrictEqual(withPayment.emittedActions, withoutPayment.emittedActions);
        assert.strictEqual(withPayment.returnValue, withoutPayment.returnValue);
    });
}

let vm;
(vmWorking ? describe : describe.skip)('XChainVM', function() {
    before(async function() {
        vm = await setupVM.call(this);
    });

    describe('context accessors (extended)', function() {
        it('should provide block timestamp', async function() {
            const result = await execute(vm,
                'module.exports = function(xchain) { return xchain.getBlockTimestamp(); };',
                { blockContext: { height: 100, timestamp: 1700000000, hash: 'abc' } }
            );
            assert.strictEqual(JSON.parse(result.returnValue), 1700000000);
        });

        it('should provide block hash', async function() {
            const result = await execute(vm,
                'module.exports = function(xchain) { return xchain.getBlockHash(); };',
                { blockContext: { height: 100, timestamp: 1700000000, hash: 'myhash' } }
            );
            assert.strictEqual(JSON.parse(result.returnValue), 'myhash');
        });

        it('should provide input param count', async function() {
            const result = await execute(vm,
                'module.exports = function(xchain) { return xchain.getInputParamCount(); };',
                { params: ['a', 'b', 'c'] }
            );
            assert.strictEqual(JSON.parse(result.returnValue), 3);
        });

        it('should return null for out-of-bounds getInputParam', async function() {
            const result = await execute(vm,
                'module.exports = function(xchain) { return xchain.getInputParam(5); };',
                { params: ['a', 'b'] }
            );
            assert.strictEqual(result.returnValue, 'null');
        });

        it('should return 0 for getInputParamCount with no params', async function() {
            const result = await execute(vm,
                'module.exports = function(xchain) { return xchain.getInputParamCount(); };',
                { params: [] }
            );
            assert.strictEqual(JSON.parse(result.returnValue), 0);
        });

        registerTransactionPaymentAccessorTests();
    });
});
