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
const { meterCode } = require('../../../src/metering.js');
const { CLOSURE_GAS } = require('../../../src/metering/allocation_costs.js');

const ARMED = { specEvalOrder: true, meterCallSpread: true, meterRestPattern: true, nativeStackTerminal: true, meterToNumber: true, meterAllocations: true };
const DEPTH = { ...ARMED, nativeDepth: true };
const escape = (text) => text.replace(/[()[\]{}?]/g, '\\$&');
const SOURCE = 'class A{} class B extends A{} function f(o,k,a=o[k](1)){return o instanceof f} module.exports=function(){return new B(1)}';

describe('metering under the native depth rule', function () {
    it('changes nothing while the rule is off', function () {
        for (const flags of [{}, ARMED]) {
            const off = meterCode(SOURCE, flags);
            assert.strictEqual(meterCode(SOURCE, { ...flags, nativeDepth: false }), off);
            assert.doesNotMatch(off, /super|__gasp/);
        }
    });

    it('leaves a source with none of the counted forms as it is', function () {
        const plain = 'class A{constructor(a=1){this.a=a} m(){return this.a}} module.exports=function(x){return new A(x).m()+[1].map(function(v){return v})["join"]()}';
        assert.strictEqual(meterCode(plain, DEPTH), meterCode(plain, ARMED));
    });

    it('gives only a derived class without a constructor the counted one', function () {
        const text = meterCode('class A{} class B extends A{} class C extends B{constructor(){super()}} var D=class extends A{};', { ...DEPTH, meterToNumber: false });
        assert.strictEqual(text.split('super(...__arrspread(arguments, 3))').length - 1, 2);
        assert.strictEqual(text.split('constructor()').length - 1, 3);
    });

    it('runs a parameter list that runs code inside the guard, and weighs both frames', function () {
        const text = meterCode('function f(a,b=g()){return a} function h(a,b=1){return a}', { ...DEPTH, meterToNumber: false });
        const once = escape('{[(__gaspo ? __gaspo = 0 : __depth_enter(1000000000), "length")]: __gaspq}');
        assert.match(text, new RegExp('function f\\(__gasp0, __gasp1 = void 0\\) \\{\\s*const __gasd = __depth_enter\\(2\\);\\s*try \\{\\s*' +
            '__gas\\(' + CLOSURE_GAS + '\\);\\s*let __gaspo = 1;\\s*return \\(\\(' + once + ', a, b = [\\s\\S]*?\\}\\)\\("", __gasp0, __gasp1\\)'));
        assert.match(text, /function h\(a, b = 1\) \{\s*const __gasd = __depth_enter\(1\);/);
    });

    it('weighs a function that reads, writes, counts, deletes or tests through a run-time key like any other', function () {
        const weigh = (text) => meterCode(text, { ...DEPTH, meterToNumber: false }).match(/function f\(o, k\) \{\s*const \w+ = __depth_enter\(([\d.]+)\)/)[1];
        for (const body of ['return o[k]', 'return o[k]()', 'return o["k"+k]', 'delete o[k]', 'return k in o'])
            assert.strictEqual(weigh('function f(o,k){' + body + '}'), '1', body);
        for (const body of ['o["k"+k]=1', 'o[k]=1', 'o[k]+=1', 'o[k]++', 'o[k]=o[k+1]'])
            assert.strictEqual(weigh('function f(o,k){' + body + '}'), '1', body);
        for (const body of ['o.k=1', 'o["k"]=1', 'return o[0]', 'delete o.k', 'return "k" in o'])
            assert.strictEqual(weigh('function f(o,k){' + body + '}'), '1', body);
        assert.strictEqual(weigh('function f(o,k){return function(){o[k]=1}}'), '1');
    });

    it('takes placeholder names the source does not use', function () {
        assert.match(meterCode('var __gasp0=1;function f(a={}.b){return __gasp0}', { ...DEPTH, meterToNumber: false }), /function f\(__gasp_0 = void 0\)/);
    });
});
