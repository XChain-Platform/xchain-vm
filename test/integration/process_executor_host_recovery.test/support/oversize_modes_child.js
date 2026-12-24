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
 **********************************************************************/
// Standalone script: run each oversize contract, then "return 1", in every mode, and
// print how each run ended as one JSON line.
// @ts-nocheck
const { makeVM, BASE } = require('../../process_executor.test/support/executor_setup.js');
const G = require('../../../helpers/metered_growth.js');
const { sourceGas } = require('../../../../src/metering/source_price.js');
const { ContractSimulator } = require('../../../../src/toolkit/simulator.js');

const NETWORK = process.env.XVM_TEST_NETWORK || 'mainnet';
// One block below the BTC mainnet activation of the size limit, memory and depth rules.
const AT = { network: NETWORK, blockContext: { height: 982199, timestamp: 1900000000, hash: 'ab' } };
const ONE = 'module.exports = function(){ return 1; };';
const NAMES = process.argv.slice(2);
if (NAMES.includes('AT_LIMIT') || NAMES.includes('OVER_LIMIT')) {
    const { ALLOCATION_METERED_CHARS } = require('../../../../src/metering/size_limit.js');
    const { meterCode } = require('../../../../src/metering.js');
    const size = (code) => meterCode(code, { specEvalOrder: true, meterCallSpread: true, meterRestPattern: true,
        meterToNumber: true, nativeStackTerminal: true, meterAllocations: true, nativeDepth: true }).length;
    [G.AT_LIMIT, G.OVER_LIMIT] = G.edge(size, ALLOCATION_METERED_CHARS);
}
const PRICES = Object.fromEntries(NAMES.map((name) => [name, sourceGas(G[name])]));
const settle = (run) => run.then((r) => r, (e) => ({ halt: e.code, message: e.message }));

async function direct(execution) {
    const vm = makeVM(execution);
    vm.beginBlock();
    const out = {};
    for (const name of NAMES) out[name] = await settle(vm.execute({ ...BASE, ...AT, code: G[name] }));
    out.next = (await settle(vm.execute({ ...BASE, ...AT, code: ONE }))).returnValue;
    await vm.shutdown();
    return out;
}

async function simulated(execution) {
    const sim = new ContractSimulator({ network: NETWORK, block: { height: AT.blockContext.height }, limits: { maxMemory: 8 }, execution });
    const out = {};
    for (const name of NAMES) {
        const { contractIndex } = await sim.deploy(G[name]);
        out[name] = await settle(sim.call(contractIndex, 'default', []));
    }
    const { contractIndex } = await sim.deploy(ONE);
    out.next = (await settle(sim.call(contractIndex, 'default', []))).returnValue;
    await sim.vm.shutdown();
    return out;
}

(async () => {
    const seen = {};
    for (const execution of (process.env.XVM_TEST_MODES || 'in-process,subprocess').split(',')) {
        seen[execution] = await direct(execution);
        seen['simulator ' + execution] = await simulated(execution);
    }
    for (const out of Object.values(seen)) out.prices = PRICES;
    console.log('@@' + JSON.stringify(seen));
    process.exit(0);
})();
