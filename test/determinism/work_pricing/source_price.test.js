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
 * XChain VM: the price of a contract source
 *
 * Under the allocation meter each run pays for the lint and the metering of its source, by
 * the tokens in it. The price is the same whatever a host has cached and wherever the run is
 * made, it is paid before the work, and with the rule off nothing changes.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const { makeVM, BASE, GAS_CEILING } = require('../../integration/process_executor.test/support/executor_setup.js');
const { ContractSimulator } = require('../../../src/toolkit/simulator.js');
const { sourceTokens, sourceGas } = require('../../../src/metering/source_price.js');
const { FUNCTIONS_16K } = require('../../helpers/metered_growth.js');
const C = require('../../../src/metering/allocation_costs.js');

const MAX_CODE = 65536;
const at = (network, code, extra) => ({ ...BASE, network, code, blockContext: { height: 9000000, timestamp: 1900000000, hash: 'ab' }, ...extra });
const padded = (tokens) => 'module.exports=function(x){return 7;' + ';'.repeat(tokens - 14) + '};';
const ORDINARY = 'module.exports=function(x){var a=x.getInputParams();return a.length;};';

describe('the tokens of a source', function () {
    it('counts what the parser reads, and neither spaces nor comments', function () {
        assert.strictEqual(sourceTokens('a = b + 1; // c d e'), 6);
        assert.strictEqual(sourceTokens('/* c d */ a=b+1;'), 6);
        assert.strictEqual(sourceTokens('"one two three"'), 1);
        assert.strictEqual(sourceTokens(''), 0);
        assert.strictEqual(sourceTokens('x=// c\u2028y'), 3);
    });

    it('counts each character left of a text it cannot read', function () {
        assert.strictEqual(sourceTokens('a "open'), 1 + ' "open'.length);
        assert.strictEqual(sourceTokens('a;\u0000bcd'), 2 + 4);
    });

    it('counts no more tokens than the source has characters', function () {
        assert.strictEqual(sourceTokens('``'), 2);
        assert.strictEqual(sourceTokens('`a`'), 3);
        assert.strictEqual(sourceTokens('`${a}`'), 5);
        for (const text of ['`'.repeat(65536), '``;'.repeat(21845), '`${`'.repeat(9000), '``"open', '``\u0000``', '`${``}`'.repeat(500) + '#'])
            assert.ok(sourceTokens(text) <= text.length, text.slice(0, 12) + ' ' + sourceTokens(text) + ' of ' + text.length);
    });

    it('reads nesting of any depth without the host stack', function () {
        assert.strictEqual(sourceTokens('('.repeat(60000)), 60000);
        assert.strictEqual(sourceTokens('/' + '('.repeat(30000) + ')'.repeat(30000) + '/'), 1);
        assert.ok(sourceTokens('`${'.repeat(20000)) >= 20000);
    });
});

describe('the price of a source', function () {
    it('is small up to the tokens of an ordinary contract and steep past them', function () {
        assert.strictEqual(sourceGas(''), 1);
        assert.strictEqual(sourceGas(';'.repeat(16)), 1);
        assert.strictEqual(sourceGas(';'.repeat(17)), 2);
        assert.strictEqual(sourceGas(';'.repeat(C.SOURCE_TOKENS_ORDINARY)), 384);
        assert.strictEqual(sourceGas(';'.repeat(C.SOURCE_TOKENS_ORDINARY + 16)), 385 + 16 * C.SOURCE_TOKEN_GAS);
    });

    it('is for the tokens, however long the text is', function () {
        const long = 'x'.repeat(60000);
        for (const text of ['var a="' + long + '";', 'var a=1;//' + long, 'var ' + long + '=1;', 'var a=1;' + ' '.repeat(60000)]) assert.strictEqual(sourceGas(text), 1);
    });

    it('leaves the source with the most tokens gas to run', function () {
        assert.strictEqual(sourceGas(';'.repeat(MAX_CODE)), 835584);
        assert.strictEqual(sourceGas('`'.repeat(MAX_CODE)), 835584);
        assert.ok(sourceGas(';'.repeat(MAX_CODE)) < 0.85 * GAS_CEILING);
    });
});

describe('the charge for a source', function () {
    this.timeout(60000);

    it('is the same on a fresh VM, a used one, one with empty caches, in a worker and in the simulator', async function () {
        for (const code of [ORDINARY, padded(7000)]) {
            const vm = makeVM('in-process');
            const first = await vm.execute(at('regtest', code));
            assert.strictEqual(first.success, true, first.error);
            const results = [await vm.execute(at('regtest', code))];
            for (const cache of [vm._boundedText, vm._boundedVerdicts, vm._sourceUnits]) cache.clear();
            results.push(await vm.execute(at('regtest', code)), await makeVM('in-process').execute(at('regtest', code)));
            const worker = makeVM('subprocess');
            try { results.push(await worker.execute(at('regtest', code)), await worker.execute(at('regtest', code))); } finally { await worker.shutdown(); }
            for (const result of results) assert.deepStrictEqual(result, first);
            const sim = new ContractSimulator({ coin: 'BTC', network: 'regtest', block: { height: 9000000, timestamp: 1900000000 } });
            try { assert.strictEqual((await sim.vm.execute(at('regtest', code))).gasUsed, first.gasUsed); } finally { await sim.close(); }
        }
    });

    it('adds the price and nothing else', async function () {
        const vm = makeVM('in-process');
        const run = async (tokens) => (await vm.execute(at('regtest', padded(tokens)))).gasUsed;
        const lint = (tokens) => Math.ceil(padded(tokens).length / 256);
        const [few, many] = [await run(5000), await run(8000)];
        assert.strictEqual(sourceTokens(padded(8000)), 8000);
        const straight = Math.floor(3 * 8000 / C.BLOCK_WORK_PER_GAS) - Math.floor(3 * 5000 / C.BLOCK_WORK_PER_GAS);
        const paid = many - few - (lint(8000) - lint(5000)) - (sourceGas(padded(8000)) - sourceGas(padded(5000)));
        assert.ok(paid >= 0 && paid <= straight + 1, String(paid));
    });

    it('ends a run that cannot pay before the source is linted or metered', async function () {
        const vm = makeVM('in-process'), code = padded(8000);
        vm.getLintVerdict = vm.getMeteredCode = () => { throw new Error('worked on a source that was not paid for'); };
        const result = await vm.execute(at('regtest', code, { gasCeiling: 5000 }));
        assert.strictEqual(result.error, 'out_of_gas: used ' + sourceGas(code) + ' of 5000');
        assert.strictEqual(result.gasUsed, 5000);
    });

    it('is paid by a source that is refused for its size too, which is metered once', async function () {
        const vm = makeVM('in-process');
        const nested = FUNCTIONS_16K;
        const first = await vm.execute(at('regtest', nested));
        assert.strictEqual(first.error, 'error: contract too large to run once metered');
        assert.ok(first.gasUsed > sourceGas(nested));
        assert.strictEqual(vm._boundedText.size, 1);
        assert.strictEqual(vm._boundedText.bytes, 256);
        assert.deepStrictEqual(await vm.execute(at('regtest', nested)), first);
    });

    it('lets the densest stored source run to its end', async function () {
        const code = padded(MAX_CODE - 40);
        const result = await makeVM('in-process').execute(at('regtest', code));
        assert.strictEqual(result.success, true, result.error);
        assert.strictEqual(result.returnValue, '7');
    });
});

describe('the price a deploy is told', function () {
    this.timeout(60000);

    it('is reported with the manifest where the rule is on, whether or not the read worked', async function () {
        const vm = makeVM('in-process'), block = at('regtest', '');
        const good = await vm.readManifest(ORDINARY, block);
        assert.strictEqual(good.success, true, good.error);
        assert.strictEqual(good.sourceGas, sourceGas(ORDINARY));
        const bad = await vm.readManifest('throw 1;', block);
        assert.deepStrictEqual([bad.success, bad.sourceGas], [false, 1]);
    });

    it('is absent, and nothing is charged, where the rule is off', async function () {
        const vm = makeVM('in-process');
        // One block below the BTC allocation meter activation on each public network.
        const below = { mainnet: 982199, testnet: 168719 };
        for (const network of ['mainnet', 'testnet']) {
            const off = (code) => at(network, code, { blockContext: { height: below[network], timestamp: 1900000000, hash: 'ab' } });
            assert.deepStrictEqual(Object.keys(await vm.readManifest(ORDINARY, off(''))), ['success', 'manifest', 'error']);
            const run = async (tokens) => (await vm.execute(off(padded(tokens)))).gasUsed;
            assert.strictEqual(await run(8000) - await run(5000), Math.ceil(padded(8000).length / 256) - Math.ceil(padded(5000).length / 256));
        }
        assert.strictEqual(vm._sourceUnits.size, 0);
    });
});
