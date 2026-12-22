/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 **********************************************************************
 * Refuse a source the depth-scan tokenizer cannot read to its end
 * under its own activation, so an unbounded tail never halts.
 ********************************************************************/
'use strict';

const assert = require('assert');
const XChainVM = require('../../../../src/index.js');
const { validateSyntax } = require('../../../../src/syntax.js');
const { runGate } = require('../../../../src/toolkit/gate.js');
const { resolveDeployLintFlags } = require('../../../../src/toolkit/simulator/deploy_lint_flags.js');

// Exercise the slash that the tokenizer reads as a regex after a block-classified brace.
const PREFIX = 'var a, b, x;\nx = a ? {} : {} / 2;\n';
const SHALLOW = PREFIX + 'if(a){}else if(a){}';
const DEEP = PREFIX + 'var y = ' + '('.repeat(3000) + '1' + ')'.repeat(3000) + ';';
const REFUSAL = { valid: false, error: 'unsupported syntax (ES2020 maximum): Unterminated regular expression (2:17)' };

const ARMED = {
    enforceBannedAsync: true, enforceLintHardening: true, enforceBannedGenerator: true,
    enforceBannedWasm: true, enforceLintGlobalAlias: true, enforceLintOptionalChain: true,
    enforceBannedWith: true, enforceLintNestingDepth: true, enforceLintDestructure: true,
    enforceBannedRest: true, enforceLintSyntaxDepth: true, enforceLintRegexGroupDepth: true,
    enforceLintTokenizerComplete: true
};

describe('deploy-lint: tokenizer-complete activation', function () {
    this.timeout(30000);

    it('arms mainnet and regtest from genesis and testnet at its own instant', function () {
        assert.deepStrictEqual(XChainVM.LINT_TOKENIZER_COMPLETE_ACTIVATION,
            { mainnet: 0, testnet: 1796961600, regtest: 0 });
        assert.ok(Object.isSealed(XChainVM.LINT_TOKENIZER_COMPLETE_ACTIVATION));
        for (const [network, t, on] of [['mainnet', 0, true], ['regtest', 0, true], ['testnet', 1796961599, false],
            ['testnet', 1796961600, true], ['testnet', 1800000000, true], ['testnet', 9999999999, true], ['unknown', 0, false], [undefined, 0, false]])
            assert.strictEqual(XChainVM.isLintTokenizerCompleteActive(network, t), on, network + '@' + t);
        assert.strictEqual(resolveDeployLintFlags({ network: 'mainnet', coin: 'BTC', height: 0, time: 0 })
            .enforceLintTokenizerComplete, true);
        assert.strictEqual(resolveDeployLintFlags({ network: 'testnet', coin: 'BTC', height: 1, time: 1796961599 })
            .enforceLintTokenizerComplete, false);
        assert.strictEqual(resolveDeployLintFlags({ network: 'testnet', coin: 'BTC', height: 1, time: 1796961600 })
            .enforceLintTokenizerComplete, true);
    });

    it('refuses the ternary-brace prefix with a shallow tail when armed', function () {
        assert.deepStrictEqual(validateSyntax(SHALLOW, ARMED), REFUSAL);
        assert.deepStrictEqual(validateSyntax(SHALLOW), REFUSAL);
    });

    it('returns the same refusal text through validateSyntax and the toolkit gate', function () {
        const contract = 'module.exports={meta:{name:"Tokenizer probe",' +
            'description:"Exercises tokenizer completeness"},default:function(){return "ok";}};';
        const source = PREFIX + contract;
        const gateFinding = runGate(source).errors.find((e) => e.rule === 'unsupported-syntax');
        assert.ok(gateFinding, 'runGate must expose the tokenizer refusal');
        assert.deepStrictEqual(validateSyntax(source), REFUSAL);
        assert.strictEqual(gateFinding.message, REFUSAL.error);
    });

    it('refuses the ternary-brace prefix with a deep tail instead of halting', function () {
        assert.deepStrictEqual(validateSyntax(DEEP, ARMED), REFUSAL);
    });

    it('keeps the historical verdict below the activation', function () {
        assert.deepStrictEqual(validateSyntax(SHALLOW, { ...ARMED, enforceLintTokenizerComplete: false }),
            { valid: true });
    });
});
