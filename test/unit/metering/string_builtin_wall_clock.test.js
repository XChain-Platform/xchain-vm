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
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const nodeVM = require('vm');
const { meterCode } = require('../../../src/metering.js');
const { HARNESS_SOURCE } = require('../../../src/index/runtime/harness_source.js');
const {
    HARNESS_SOURCE_STRING_RECEIVER_METER,
} = require('../../../src/index/armed_harness/string_receiver_meter.js');

const GAS_CEILING = 1000000;
const FIXED_BUILTIN_GAS = 100000;
const DOCUMENTED_WORST_CASE_MS = 750;
const VECTORS = [
    ['trimLeft', "var s=' x';", 's.trimLeft();'],
    ['trimRight', "var s='x ';", 's.trimRight();'],
    ['Number.parseInt', "var s='1';", 'Number.parseInt(s,10);'],
    ['Number.parseFloat', "var s='1';", 'Number.parseFloat(s);'],
];

function fragment(source, start, end) {
    const first = source.indexOf(start);
    const last = source.indexOf(end, first);
    assert.ok(first >= 0 && last > first, `${start} harness fragment`);
    return source.slice(first, last);
}

function meterFragments(harnessSource) {
    return {
        globalMeter: fragment(harnessSource,
            '    var __meterGlobalFn = function(nm) {', '    var __globalFns ='),
        stringMeter: fragment(harnessSource,
            '    var __meterLen = function(obj, name) {', '    // Array: native scan'),
        stringInstall: fragment(harnessSource,
            "    ['indexOf', 'lastIndexOf'", '\n\n    // replace/replaceAll'),
    };
}

function contextFor(setup, harnessSource) {
    const meter = meterFragments(harnessSource);
    const context = nodeVM.createContext({});
    nodeVM.runInContext(`
        var used = 0;
        var __String = String;
        var __gas = function(n) {
            used += n;
            if (used > ${GAS_CEILING}) {
                used = ${GAS_CEILING};
                throw new Error('out_of_gas');
            }
        };
        var __allocGas = function(n) { var x = +n; if (x > 1) __gas(x); };
        var __depth_enter = function() { return 0; };
        var __depth_exit = function() {};
        var __lockMethod = function(obj, name, fn) {
            Object.defineProperty(obj, name, {
                value: fn, writable: false, configurable: false, enumerable: false
            });
        };
        ${meter.globalMeter}
        __meterGlobalFn('parseInt');
        __meterGlobalFn('parseFloat');
        ${meter.stringMeter}
        ${meter.stringInstall}
        ${setup}
        used = 0;
    `, context);
    return context;
}

function runArmed(setup, body, harnessSource = HARNESS_SOURCE_STRING_RECEIVER_METER) {
    const context = contextFor(setup, harnessSource);
    const armed = meterCode(body, { nativeStackTerminal: true });
    const started = process.hrtime.bigint();
    let error;
    try {
        nodeVM.runInContext(armed, context, { timeout: 2000 });
    } catch (caught) {
        error = caught;
    }
    return {
        armed,
        error,
        gasUsed: context.used,
        calls: context.calls,
        observed: context.observed,
        elapsedMs: Number(process.hrtime.bigint() - started) / 1e6,
    };
}

function assertGatedCharge(name, setup, call) {
    const body = `var calls=0;${call}calls++;`;
    const legacy = runArmed(setup, body, HARNESS_SOURCE);
    const gated = runArmed(setup, body);
    assert.ifError(legacy.error);
    assert.ifError(gated.error);
    assert.strictEqual(gated.armed, legacy.armed, name + ': meterCode output drift');
    assert.ok(gated.gasUsed >= legacy.gasUsed + FIXED_BUILTIN_GAS,
        `${name}: gated ${gated.gasUsed} vs legacy ${legacy.gasUsed}`);
}

function assertUnrelatedNamesUncharged() {
    const source = `
        var observed = 0;
        (function() {
            var calls = 0;
            var obj = { trimLeft: function(){ calls++; }, trimRight: function(){ calls++; },
                trimStart: function(){ calls++; }, trimEnd: function(){ calls++; } };
            var sharedInt = function(){ calls++; };
            var sharedFloat = function(){ calls++; };
            var parseInt = sharedInt;
            var parseFloat = sharedFloat;
            var Number = { parseInt: sharedInt, parseFloat: sharedFloat };
            obj.trimLeft(); obj.trimRight(); obj.trimStart(); obj.trimEnd();
            parseInt(); parseFloat(); Number.parseInt(); Number.parseFloat();
            observed = calls;
        })();
    `;
    const result = runArmed('', source);
    assert.ifError(result.error);
    assert.strictEqual(result.observed, 8);
    assert.ok(result.gasUsed < 100000, 'unrelated call received the raised charge');
    assert.strictEqual(result.armed.includes('__gas(100000)'), false);
}

function assertTrimEvaluationOnce() {
    const source = `
        var observed = 0;
        (function() {
            var receivers = 0;
            var getters = 0;
            var calls = 0;
            var obj = {
                get trimLeft() { getters++; return function() { calls++; }; },
                get trimRight() { getters++; return function() { calls++; }; }
            };
            function receiver() { receivers++; return obj; }
            receiver().trimLeft();
            receiver().trimRight();
            observed = receivers * 100 | getters * 10 | calls;
        })();
    `;
    const result = runArmed('', source);
    assert.ifError(result.error);
    assert.strictEqual(result.observed, 222);
    assert.ok(result.gasUsed < 100000, 'unrelated accessor received the raised charge');
    assert.strictEqual(result.armed.includes('__gas(100000)'), false);
}

function assertCanonicalTrimNamesUncharged() {
    const legacy = runArmed("var s=' x ';", 's.trimStart();s.trimEnd();', HARNESS_SOURCE);
    const gated = runArmed("var s=' x ';", 's.trimStart();s.trimEnd();');
    assert.ifError(legacy.error);
    assert.ifError(gated.error);
    assert.strictEqual(gated.gasUsed, legacy.gasUsed,
        `trimStart/trimEnd: gated ${gated.gasUsed} vs legacy ${legacy.gasUsed}`);
}

function assertBurnsWithinBound(name, setup, call) {
    const result = runArmed(setup, `var calls=0;for(;;){${call}calls++;}`);
    assert.ok(result.armed.includes('__depth_enter'), name + ': armed meterCode output missing');
    assert.ok(result.error, name + ': did not exhaust gas');
    assert.match(result.error.message, /out_of_gas/, name + ': ' + result.error.message);
    assert.ok(result.calls > 0, name + ': no calls completed');
    assert.ok(result.calls < 12, name + ': gated per-call charge did not execute');
    assert.strictEqual(result.gasUsed, GAS_CEILING, name + ': gasUsed ' + result.gasUsed);
    assert.ok(result.elapsedMs <= DOCUMENTED_WORST_CASE_MS,
        `${name}: ${result.elapsedMs.toFixed(1)} ms exceeds ${DOCUMENTED_WORST_CASE_MS} ms`);
    return result;
}

describe('string builtin wall clock', function () {
    this.timeout(10000);

    it('installs the aliases only in the gated harness', function () {
        assert.strictEqual(HARNESS_SOURCE.includes('__meterAlias'), false);
        assert.strictEqual(HARNESS_SOURCE_STRING_RECEIVER_METER.includes('__meterAlias'), true);
    });

    for (const [name, setup, call] of VECTORS) {
        it(`${name} raises its per-call charge only behind the metering gate`, function () {
            assertGatedCharge(name, setup, call);
        });
    }

    it('does not raise the charge for similarly named methods or shadowed parses', function () {
        assertUnrelatedNamesUncharged();
    });

    it('evaluates unrelated trim receivers and accessors once', function () {
        assertTrimEvaluationOnce();
    });

    it('does not raise the charge for String trimStart or trimEnd', function () {
        assertCanonicalTrimNamesUncharged();
    });

    for (const [name, setup, call] of VECTORS) {
        it(`${name} burns 1M gas within the probe worst case through armed meterCode`, function () {
            const result = assertBurnsWithinBound(name, setup, call);
            this.test.title += ` (${result.elapsedMs.toFixed(1)} ms)`;
        });
    }
});
