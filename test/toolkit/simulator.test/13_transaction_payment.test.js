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
 * Toolkit simulator parity for xchain.getTransactionPayment.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');

let ContractSimulator = null;
try {
    ({ ContractSimulator } = require('../../../src/toolkit/simulator.js'));
} catch (e) {
    console.log('Skipping toolkit simulator tests (isolated-vm unavailable):', e.message);
}

const CONTRACT = `module.exports={
meta:{name:'Payment probe',description:'Exercises transaction payment context'},
initialize:function(x){x.state.set('constructorType',typeof x.getTransactionPayment);},
read:function(x){var available=typeof x.getTransactionPayment==='function';return JSON.stringify({
type:typeof x.getTransactionPayment,tok:available?x.getTransactionPayment('TOK'):null,
proto:available?x.getTransactionPayment('__proto__'):null});},
constructorType:function(x){return x.state.get('constructorType');},
guard:function(x){return typeof x.getTransactionPayment;}
};`;

function decode(result) {
    assert.strictEqual(result.success, true, result.error);
    return JSON.parse(result.returnValue);
}

async function deployAt(opts) {
    const sim = new ContractSimulator(opts);
    const dep = await sim.deploy(CONTRACT);
    return { sim, dep };
}

function paymentSeed() {
    const seed = { TOK: 110 };
    Object.defineProperty(seed, '__proto__', { value: '7', enumerable: true });
    return seed;
}

(ContractSimulator ? describe : describe.skip)('Toolkit ContractSimulator: transaction payment', function () {
    this.timeout(60000);

    it('exposes an empty context on regtest and keeps supplied payments per call', async function () {
        const { sim, dep } = await deployAt();
        try {
            assert.deepStrictEqual(JSON.parse(decode(await sim.call(dep.contractIndex, 'read'))),
                { type: 'function', tok: null, proto: null });
            assert.deepStrictEqual(JSON.parse(decode(await sim.call(dep.contractIndex, 'read', [], {
                transactionPayment: paymentSeed()
            }))), { type: 'function', tok: '110', proto: '7' });
            assert.deepStrictEqual(JSON.parse(decode(await sim.call(dep.contractIndex, 'read'))),
                { type: 'function', tok: null, proto: null }, 'payment context must not leak to the next call');
        } finally { await sim.close(); }
    });

    it('switches the accessor on at the mainnet activation boundary', async function () {
        const below = await deployAt({ coin: 'BTC', network: 'mainnet', block: { height: 981499 } });
        const at = await deployAt({ coin: 'BTC', network: 'mainnet', block: { height: 981500 } });
        try {
            assert.strictEqual(JSON.parse(decode(await below.sim.call(below.dep.contractIndex, 'read'))).type,
                'undefined');
            assert.strictEqual(JSON.parse(decode(await at.sim.call(at.dep.contractIndex, 'read'))).type,
                'function');
        } finally {
            await below.sim.close();
            await at.sim.close();
        }
    });

    it('omits an early supplied context and warns once', async function () {
        const { sim, dep } = await deployAt({ coin: 'BTC', network: 'mainnet', block: { height: 981499 } });
        const warnings = [];
        const originalWarn = console.warn;
        console.warn = (message) => warnings.push(String(message));
        try {
            for (let i = 0; i < 2; i++) {
                const result = JSON.parse(decode(await sim.call(dep.contractIndex, 'read', [], {
                    transactionPayment: { TOK: '110' }
                })));
                assert.deepStrictEqual(result, { type: 'undefined', tok: null, proto: null });
            }
            assert.strictEqual(warnings.filter((line) => line.includes('transactionPayment was omitted')).length, 1);
        } finally {
            console.warn = originalWarn;
            await sim.close();
        }
    });
});

(ContractSimulator ? describe : describe.skip)('Toolkit ContractSimulator: transaction payment modes', function () {
    this.timeout(60000);

    it('keeps payment context out of constructors and controller guards', async function () {
        const { sim, dep } = await deployAt();
        try {
            assert.strictEqual(decode(await sim.call(dep.contractIndex, 'constructorType')), 'undefined');
            assert.strictEqual(decode(await sim.callGuard(dep.contractIndex)), 'undefined');
        } finally { await sim.close(); }
    });

    it('passes a supplied payment context through subprocess execution', async function () {
        const { sim, dep } = await deployAt({ execution: 'subprocess' });
        try {
            const result = JSON.parse(decode(await sim.call(dep.contractIndex, 'read', [], {
                transactionPayment: paymentSeed()
            })));
            assert.deepStrictEqual(result, { type: 'function', tok: '110', proto: '7' });
        } finally { await sim.close(); }
    });
});
