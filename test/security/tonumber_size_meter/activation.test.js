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
const XChainVM = require('../../../src/index.js');
const activation = require('../../../src/index/height_gates/tonumber_size_meter.js');
const select = require('../../../src/index/armed_harness/select.js');
const { meterCode } = require('../../../src/metering.js');
const { createVM } = require('../../fuzz/helpers/harness.js');

const TESTNET_ARMED = 1796644800;

describe('ToNumber size meter activation', function () {
    it('exports a sealed gate that is unarmed off regtest', function () {
        assert.strictEqual(XChainVM.TONUMBER_SIZE_METER_ACTIVATION,
            activation.TONUMBER_SIZE_METER_ACTIVATION);
        assert.strictEqual(XChainVM.isToNumberSizeMeterActive, activation.isToNumberSizeMeterActive);
        assert.ok(Object.isSealed(XChainVM.TONUMBER_SIZE_METER_ACTIVATION));
        assert.deepStrictEqual(XChainVM.TONUMBER_SIZE_METER_ACTIVATION, {
            mainnet: 0, testnet: TESTNET_ARMED, regtest: 0,
        });
        assert.strictEqual(XChainVM.isToNumberSizeMeterActive('regtest', NaN), true);
        assert.strictEqual(XChainVM.isToNumberSizeMeterActive('unknown', 4000000000), false);
    });

    it('arms mainnet from genesis and testnet at the release instant', function () {
        assert.strictEqual(XChainVM.isToNumberSizeMeterActive('mainnet', 1), true);
        assert.strictEqual(XChainVM.isToNumberSizeMeterActive('testnet', TESTNET_ARMED - 1), false);
        assert.strictEqual(XChainVM.isToNumberSizeMeterActive('testnet', TESTNET_ARMED), true);
    });

    it('selects its own harness bit before the terminal rule', function () {
        const rule = select.RULES.find(({ LABEL }) => LABEL === 'tonumber size meter');
        assert.ok(rule);
        const at = select.RULES.indexOf(rule);
        assert.ok(at < select.RULES.length - 1);
        assert.strictEqual(select.RULES[at + 1].LABEL, 'transaction payment');
        assert.strictEqual(select.RULES.at(-1).LABEL, 'native stack terminal');
        assert.strictEqual(select.harnessMask({ toNumberSizeMeter: true }),
            1 << select.RULES.indexOf(rule));
    });

    it('keeps unarmed metering byte-identical and partitions the cache bit', function () {
        const code = 'module.exports=function(){var s="5";return +s+s*1;};';
        assert.strictEqual(meterCode(code), meterCode(code, { meterToNumber: false }));
        const armed = meterCode(code, { meterToNumber: true });
        assert.match(armed, /__objspreadmeter\(s, 1\)/);
        const vm = createVM();
        const legacy = vm.getMeteredCode(code, false, false, false, null, false, false);
        const gated = vm.getMeteredCode(code, false, false, false, null, false, true);
        assert.notStrictEqual(legacy, gated);
        assert.strictEqual(vm._meteredCache.size, 2);
    });

    it('rewrites every coercing operator family through reserved helpers', function () {
        const source = 'var a=+s,b=-s,c=~s,d=s*1,e=s<1,f=s==1;x-=s;o[k]*=s;x++;--o[k];';
        const armed = meterCode(source, { meterToNumber: true });
        assert.match(armed, /\+__objspreadmeter\(s, 1\)/);
        assert.match(armed, /__setconcatL\(s, \(\) => 1, null, "a", "\*"\)/);
        assert.match(armed, /"b", "<"/);
        assert.match(armed, /"b", "=="/);
        assert.match(armed, /"i", "-="/);
        assert.match(armed, /"m", "\*="/);
        assert.match(armed, /"i", "\+\+post"/);
        assert.match(armed, /"m", "--pre"/);
    });
});
