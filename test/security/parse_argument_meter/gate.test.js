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
 **********************************************************************
 * Parse argument metering.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const { createVM, execute, XChainVM } = require('../../fuzz/helpers/harness.js');
const {
    PARSE_ARGUMENT_METER_ACTIVATION,
    isParseArgumentMeterActive,
} = require('../../../src/index/height_gates/parse_argument_meter.js');
const { TOSTRING_SIZE_METER_ACTIVATION } = require('../../../src/index/tostring_size_meter.js');
const { HARNESS_SOURCE } = require('../../../src/index/runtime/harness_source.js');
const select = require('../../../src/index/armed_harness/select.js');
const parseRule = require('../../../src/index/armed_harness/parse_argument_meter.js');
const { HARNESS_SOURCE_STRING_RECEIVER_METER } = require('../../../src/index/armed_harness/string_receiver_meter.js');
const {
    HARNESS_SOURCE_OBSERVABLE_NATIVE_INPUT_METER,
} = require('../../../src/index/armed_harness/observable_native_input_meter.js');

const LATE = { height: 100, timestamp: 4000000000, hash: 'parse-meter' };
const TESTNET_ARMED = 1796644800;
const TESTNET_BEFORE = { ...LATE, timestamp: TESTNET_ARMED - 1 };
const FLAT_PARSE_GAS = 100000;
const TABLE_GAS_CEILING = 50000000;
const ENTRY_POINTS = ['parseInt(s)', 'parseFloat(s)', 'Number.parseInt(s, 10)', 'Number.parseFloat(s)'];
const bitOf = (label) => 1 << select.RULES.findIndex(({ LABEL }) => LABEL === label);
const PARSE_BIT = bitOf('parse argument meter');
const METERS = [
    ['string receiver meter', HARNESS_SOURCE_STRING_RECEIVER_METER],
    ['observable native input meter', HARNESS_SOURCE_OBSERVABLE_NATIVE_INPUT_METER],
];

async function run(body, network, gasCeiling = 1000000, blockContext = LATE) {
    const vm = createVM({ gasCeiling, maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try {
        return await execute(vm, `module.exports = function() { ${body} };`,
            { method: 'default', network, blockContext });
    } finally { if (vm.endBlock) vm.endBlock(); }
}

// Run with one activation entry set for the duration, restoring it after.
async function withGate(map, network, value, fn) {
    const saved = map[network];
    map[network] = value;
    try { return await fn(); } finally { map[network] = saved; }
}

const asIs = (fn) => fn();
const parseOff = (fn) => withGate(PARSE_ARGUMENT_METER_ACTIVATION, 'regtest', null, fn);
// Hold the toString size meter off with a block time past LATE: a null regtest
// entry would fall back to mainnet's genesis arm and leave it on.
const toStringMeterOff = (fn) => withGate(TOSTRING_SIZE_METER_ACTIVATION, 'regtest', LATE.timestamp + 1, fn);

// Measure the gas one parse call adds to a body that only builds its argument.
async function parseGas(prefix, call, network = 'regtest', blockContext = LATE) {
    // Both bodies return the same text, so a charge on the returned text cancels out.
    const bare = await run(prefix + "return 'number';", network, 1000000, blockContext);
    const parsed = await run(prefix + 'var r = ' + call + '; return typeof r;',
        network, 1000000, blockContext);
    assert.strictEqual(bare.success, true, 'bare: ' + bare.error);
    assert.strictEqual(parsed.success, true, call + ': ' + parsed.error);
    assert.strictEqual(JSON.parse(parsed.returnValue), 'number', call);
    return parsed.gasUsed - bare.gasUsed;
}

const numeral = (n) => `var s = '7'.repeat(${n}); `;
const numeralObject = (n) => numeral(n) + 'var o = { toString: function() { return s; } }; ';

describe('parse argument meter activation', function () {
    it('is sealed, exported and armed at each network instant', function () {
        assert.deepStrictEqual(PARSE_ARGUMENT_METER_ACTIVATION,
            { mainnet: 0, testnet: TESTNET_ARMED, regtest: 0 });
        assert.strictEqual(Object.isSealed(PARSE_ARGUMENT_METER_ACTIVATION), true);
        assert.strictEqual(XChainVM.PARSE_ARGUMENT_METER_ACTIVATION, PARSE_ARGUMENT_METER_ACTIVATION);
        assert.strictEqual(XChainVM.isParseArgumentMeterActive, isParseArgumentMeterActive);
        assert.strictEqual(isParseArgumentMeterActive('regtest', 0), true);
        assert.strictEqual(isParseArgumentMeterActive('mainnet', 0), true);
        assert.strictEqual(isParseArgumentMeterActive('testnet', TESTNET_ARMED - 1), false);
        assert.strictEqual(isParseArgumentMeterActive('testnet', TESTNET_ARMED), true);
        for (const network of ['unknown', undefined])
            assert.strictEqual(isParseArgumentMeterActive(network, LATE.timestamp), false);
        const mask = (network) => select.executionHarnessMask({ network, blockContext: LATE }, 'BTC', 1e9, true, true);
        assert.strictEqual(mask('mainnet') & PARSE_BIT, PARSE_BIT);
        assert.strictEqual(mask('testnet') & PARSE_BIT, PARSE_BIT);
        assert.strictEqual(mask('regtest') & PARSE_BIT, PARSE_BIT);
    });

    it('keeps every harness without the parse bit as released', function () {
        assert.strictEqual(select.harnessSourceFor(PARSE_BIT), HARNESS_SOURCE);
        for (const [label, source] of METERS) {
            assert.strictEqual(select.harnessSourceFor(bitOf(label)), source, label);
            assert.strictEqual(source.split(parseRule.FLAT_PARSE_EDIT_TO).length, 2, label);
        }
    });

    it('swaps only the flat parse line beside either meter', function () {
        for (const [label] of METERS) {
            const flat = select.harnessSourceFor(bitOf(label));
            const priced = select.harnessSourceFor(bitOf(label) | PARSE_BIT);
            assert.strictEqual(priced,
                flat.replace(parseRule.FLAT_PARSE_EDIT_TO, () => parseRule.PRICED_PARSE_EDIT_TO), label);
            assert.strictEqual(priced.split('\n').length, flat.split('\n').length, label);
            assert.ok(!priced.includes('__gas(100000); return base.apply'), label);
        }
    });

    it('refuses a parse edit it cannot reprice', function () {
        const { PARSE_EDIT_FROM, FLAT_PARSE_EDIT_TO, repriceParseEdits } = parseRule;
        assert.throws(() => repriceParseEdits('m', [[PARSE_EDIT_FROM, PARSE_EDIT_FROM]]),
            /no longer carries the flat charge/);
        assert.throws(() => repriceParseEdits('m', []), /matched 0 times/);
        assert.throws(() => repriceParseEdits('m', [[PARSE_EDIT_FROM, FLAT_PARSE_EDIT_TO],
            [PARSE_EDIT_FROM, FLAT_PARSE_EDIT_TO]]), /matched 2 times/);
    });
});

(XChainVM ? describe : describe.skip)('parse argument meter gas', function () {
    this.timeout(120000);

    it('keeps the flat charge with the gate off and before the testnet instant', async function () {
        const armed = await parseGas(numeral(1), 'parseInt(s)');
        const off = await parseOff(() => parseGas(numeral(1), 'parseInt(s)'));
        const before = await parseGas(numeral(1), 'parseInt(s)', 'testnet', TESTNET_BEFORE);
        const mainnet = await parseGas(numeral(1), 'parseInt(s)', 'mainnet');
        assert.ok(off >= FLAT_PARSE_GAS, String(off));
        assert.strictEqual(before, off);
        assert.strictEqual(mainnet, armed);
        assert.strictEqual(off - armed, FLAT_PARSE_GAS - parseRule.PARSE_BASE_GAS);
    });

    it('charges a short parse a small base on every entry point', async function () {
        for (const call of ENTRY_POINTS) {
            const gas = await parseGas(numeral(1), call);
            assert.ok(gas >= parseRule.PARSE_BASE_GAS && gas < 1000, call + ': ' + gas);
        }
    });

    it('grows with the parsed length at one gas per character', async function () {
        for (const call of ENTRY_POINTS) {
            const short = await parseGas(numeral(10), call);
            const long = await parseGas(numeral(10000), call);
            assert.strictEqual(long - short, 9990, call);
        }
    });

    it('prices a converted argument by its length where the toString size meter is off', async function () {
        const growth = async () => (await parseGas(numeralObject(10000), 'parseInt(o)')) -
            (await parseGas(numeralObject(10), 'parseInt(o)'));
        assert.strictEqual(await toStringMeterOff(growth), 9990);
        assert.strictEqual(await toStringMeterOff(() => parseOff(growth)), 0);
    });

    it('charges a converted argument once whether or not the toString size meter is armed', async function () {
        for (const prefix of [numeralObject(10000), numeral(10000) + 'var o = new String(s); ']) {
            const both = await parseGas(prefix, 'parseInt(o)');
            const parseOnly = await toStringMeterOff(() => parseGas(prefix, 'parseInt(o)'));
            assert.strictEqual(both, parseOnly, prefix);
            assert.ok(both >= 10000 + parseRule.PARSE_BASE_GAS && both < 20000, prefix + ': ' + both);
        }
    });

    it('converts a two-faced argument once and parses what it charged', async function () {
        const body = 'var calls = 0, o = { toString: function() { calls++; ' +
            "return calls === 1 ? '7' : '7'.repeat(30000); } }; return [calls, parseInt(o, 10), calls];";
        for (const config of [asIs, toStringMeterOff]) {
            const result = await config(() => run(body, 'regtest', 20000));
            assert.strictEqual(result.success, true, result.error);
            assert.deepStrictEqual(JSON.parse(result.returnValue), [0, 7, 1]);
        }
    });
});

// List the inputs as contract source, each [argument, radix]; a missing radix passes undefined.
const INPUTS = "[['42'], ['  42  '], [String.fromCharCode(160, 8195) + '-17'], ['0x1F'], ['0x1F', 16], " +
    "['0x1F', 10], ['1F', 16], ['-12.5e3'], ['1e21'], ['Infinity'], ['-Infinity'], ['.5'], ['5.'], " +
    "['+7'], ['-0'], ['0b101'], ['0o17'], ['z', 36], ['10', 2], ['10', 37], ['10', 1], ['10', 0], " +
    "['10', -1], ['10', '16'], ['10', 16.9], ['10', NaN], ['10', 4294967312], [''], ['   '], ['abc'], " +
    '[null], [undefined], [true], [false], [12.75], [-0], [1e21], [0.0000005], [[]], [[12, 3]], [{}], ' +
    "[new String(' 9 ')], [new Number(8.5)], [{ toString: function() { return '0x10'; } }], " +
    '[{ valueOf: function() { return 3; } }], ' +
    "[{ toString: function() { return '11'; }, valueOf: function() { return 22; } }], " +
    "[{ toString: null, valueOf: function() { return '33'; } }], [Symbol('s')]]";

// Parse every input with each entry point and report each result, or the error the
// call threw, as text that keeps NaN and negative zero apart.
const TABLE = 'var show = function(f) { try { var r = f(); ' +
    "return r !== r ? 'NaN' : (r === 0 && 1 / r < 0 ? '-0' : String(r)); } " +
    "catch (e) { return 'throws ' + e.name + ': ' + e.message; } }; " +
    'return ' + INPUTS + '.map(function(e) { return [' +
    'show(function() { return parseInt(e[0], e[1]); }), show(function() { return parseFloat(e[0]); }), ' +
    'show(function() { return Number.parseInt(e[0], e[1]); }), ' +
    'show(function() { return Number.parseFloat(e[0]); })]; });';

(XChainVM ? describe : describe.skip)('parse argument meter coercion', function () {
    this.timeout(120000);

    it('matches the native and the flat-charge results for every input', async function () {
        const native = Function(TABLE)();
        const mainnet = await run(TABLE, 'mainnet', TABLE_GAS_CEILING);
        assert.strictEqual(mainnet.success, true, mainnet.error);
        assert.deepStrictEqual(JSON.parse(mainnet.returnValue), native);
        for (const config of [asIs, toStringMeterOff]) {
            const armed = await config(() => run(TABLE, 'regtest', TABLE_GAS_CEILING));
            const flat = await config(() => parseOff(() => run(TABLE, 'regtest', TABLE_GAS_CEILING)));
            assert.strictEqual(armed.success, true, armed.error);
            assert.strictEqual(flat.success, true, flat.error);
            assert.deepStrictEqual(JSON.parse(armed.returnValue), native);
            assert.deepStrictEqual(JSON.parse(flat.returnValue), native);
        }
    });
});
