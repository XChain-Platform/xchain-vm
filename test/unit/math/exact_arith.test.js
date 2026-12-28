/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * This file is part of XChain Platform. Licensed under the GNU Affero
 * General Public License v3.0 or later; see LICENSE.md.
 *
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const math = require('../../../src/math.js');
const { MATH_EXACT_PINNED } = require('../../../src/consensus-runtime.js');
const XChainVM = require('../../../src/index.js');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');

const { buildMathAPI } = math;
const BLOCK = { height: 0, timestamp: 1900000000, hash: 'exact-math' };
const big = '1' + '0'.repeat(70) + '7';

function exactAPI(charges) {
    return buildMathAPI(null, {
        exactArithmetic: true,
        exactGasHook: (n) => charges.push(n),
    });
}

describe('exact bounded contract arithmetic', function () {
    this.timeout(30000);

    it('pins the exact arithmetic limits to the golden and to the values the math API applies', function () {
        assert.deepStrictEqual(MATH_EXACT_PINNED, { precision: 528, maxOutputLength: 256, gasPerChar: 1 });
        assert.ok(Object.isFrozen(MATH_EXACT_PINNED));
        assert.strictEqual(math.EXACT_PRECISION, MATH_EXACT_PINNED.precision);
        assert.strictEqual(math.MAX_EXACT_OUTPUT_LENGTH, MATH_EXACT_PINNED.maxOutputLength);
        assert.strictEqual(math.EXACT_GAS_PER_CHAR, MATH_EXACT_PINNED.gasPerChar);
    });

    it('keeps legacy rounding off-gate and returns exact bounded results on-gate', function () {
        const legacy = buildMathAPI();
        const charges = [];
        const exact = exactAPI(charges);
        assert.strictEqual(legacy.subtract(legacy.add(big, '1'), big), '-7');
        assert.strictEqual(exact.subtract(exact.add(big, '1'), big), '1');
        assert.strictEqual(exact.add('1' + '0'.repeat(70) + '5', '3'),
            '1' + '0'.repeat(70) + '8');
        assert.strictEqual(exact.multiply('9'.repeat(60), '9'.repeat(60)),
            (BigInt('9'.repeat(60)) ** 2n).toString());
        assert.ok(charges.every(Number.isInteger));
        assert.ok(charges.reduce((a, b) => a + b, 0) > 0);
    });

    it('rejects outputs beyond 256 characters and leaves divide rounded', function () {
        const legacy = buildMathAPI();
        const exact = exactAPI([]);
        assert.throws(() => exact.multiply('9'.repeat(200), '9'.repeat(200)),
            /math error: exact result exceeds maximum length \(256 chars\)/);
        assert.throws(() => exact.add('1e100000', '1'),
            /math error: exact operation exceeds precision bound \(528 digits\)/);
        assert.throws(() => exact.mod('1e100000', '3'),
            /math error: exact operation exceeds precision bound \(528 digits\)/);
        assert.strictEqual(exact.add('9'.repeat(256), '0'), '9'.repeat(256));
        assert.throws(() => exact.add('9'.repeat(256), '1'),
            /math error: exact result exceeds maximum length \(256 chars\)/);
        assert.strictEqual(exact.divide('1', '3'), legacy.divide('1', '3'));
    });

    it('matches legacy add, subtract and multiply when legacy is exact', function () {
        const legacy = buildMathAPI();
        const exact = exactAPI([]);
        const values = ['0', '-0', '1', '-17', '5', '0.125', '-999.75', '1e20'];
        for (const a of values) for (const b of values) {
            assert.strictEqual(exact.add(a, b), legacy.add(a, b));
            assert.strictEqual(exact.subtract(a, b), legacy.subtract(a, b));
            assert.strictEqual(exact.multiply(a, b), legacy.multiply(a, b));
        }
    });
});

describe('exact bounded contract arithmetic', function () {
    this.timeout(30000);

    it('uses exact floor remainders without the legacy comparison tolerance', function () {
        const exact = exactAPI([]);
        const cases = [
            ['1999999999999999999', '1000000000000000000'],
            ['1' + '9'.repeat(71), '1' + '0'.repeat(71)],
            ['-5', '3'], ['5', '-3'], ['-5', '-3'],
        ];
        for (const [a, b] of cases) {
            const aa = BigInt(a);
            const bb = BigInt(b);
            let quotient = aa / bb;
            if ((aa < 0n) !== (bb < 0n) && aa % bb !== 0n) quotient--;
            assert.strictEqual(exact.mod(a, b), (aa - bb * quotient).toString());
        }
        assert.strictEqual(exact.mod('1.999999999999999999', '1'), '0.999999999999999999');
    });

    it('rejects decimal exponent overflow and underflow with a bound error', function () {
        const exact = exactAPI([]);
        assert.throws(() => exact.multiply('1e-9000000000000000', '1e-9000000000000000'),
            /math error: exact operation exceeds exponent bound/);
        assert.throws(() => exact.multiply('1e9000000000000000', '1e9000000000000000'),
            /math error: exact operation exceeds exponent bound/);
    });

    it('activates through the contract gateway from regtest genesis', async function () {
        const code = `module.exports=function(x){var b='${big}';return x.math.subtract(x.math.add(b,'1'),b);};`;
        const vm = createVM({ maxCpuTimeMs: 30000 });
        vm.beginBlock();
        try {
            const off = await execute(vm, code, { network: 'mainnet', blockContext: BLOCK });
            const on = await execute(vm, code, { network: 'regtest', blockContext: BLOCK });
            assert.strictEqual(off.returnValue, '"-7"');
            assert.strictEqual(on.returnValue, '"1"');
            assert.ok(on.gasUsed > off.gasUsed);
        } finally { vm.endBlock(); }
    });
});

describe('exact bounded contract arithmetic', function () {
    this.timeout(30000);

    it('switches the contract gateway at each public chain height', async function () {
        const code = `module.exports=function(x){var b='${big}';return x.math.subtract(x.math.add(b,'1'),b);};`;
        const vm = createVM({ maxCpuTimeMs: 30000 });
        vm.beginBlock();
        try {
            for (const [key, height] of Object.entries(XChainVM.MATH_EXACT_ARITH_ACTIVATION)) {
                const [coin, network] = key.split(':');
                const at = (h) => execute(vm, code, {
                    network, contractAddress: 'C:' + coin + ':1', blockContext: { ...BLOCK, height: h } });
                assert.strictEqual((await at(height - 1)).returnValue, '"-7"', key + ' below');
                assert.strictEqual((await at(height)).returnValue, '"1"', key + ' at');
            }
        } finally { vm.endBlock(); }
    });

    it('returns the exact remainder through the activated contract gateway', async function () {
        const code = `module.exports=function(x){return x.math.mod('1999999999999999999','1000000000000000000');};`;
        const vm = createVM({ maxCpuTimeMs: 30000 });
        vm.beginBlock();
        try {
            const off = await execute(vm, code, { network: 'mainnet', blockContext: BLOCK });
            const on = await execute(vm, code, { network: 'regtest', blockContext: BLOCK });
            assert.strictEqual(off.returnValue, '"-1"');
            assert.strictEqual(on.returnValue, '"999999999999999999"');
        } finally { vm.endBlock(); }
    });
});
