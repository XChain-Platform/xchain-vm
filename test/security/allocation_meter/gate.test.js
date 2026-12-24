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
const XChainVM = require('../../../src/index.js');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');
const costs = require('../../../src/metering/allocation_costs.js');

const BLOCK = { height: 0, timestamp: 1900000000, hash: 'allocation-meter' };
const wrap = (body) => `module.exports=function(){${body}};`;
const wideFields = Array.from({ length: 500 }, (_, i) => `this.p${i}=i;`).join('');
const repeatedWrites = Array.from({ length: 100 }, () => 'a[n++]=i;').join('');

async function run(body, network) {
    const vm = createVM({ maxCpuTimeMs: 30000 });
    vm.beginBlock();
    try { return await execute(vm, wrap(body), { network, blockContext: BLOCK }); }
    finally { vm.endBlock(); }
}

describe('static allocation and closure meter gate', function () {
    this.timeout(60000);

    it('is armed at the v1.0.13 heights, active on regtest, and partitions metered source', function () {
        const armed = {
            'BTC:mainnet': 982200, 'LTC:mainnet': 3238700, 'DOGE:mainnet': 6519700,
            'BTC:testnet': 168720, 'LTC:testnet': 5175540, 'DOGE:testnet': 68215100,
        };
        assert.deepStrictEqual(XChainVM.ALLOCATION_METER_ACTIVATION, armed);
        assert.deepStrictEqual(XChainVM.MATH_EXACT_ARITH_ACTIVATION, {
            'BTC:mainnet': null, 'LTC:mainnet': null, 'DOGE:mainnet': null,
            'BTC:testnet': null, 'LTC:testnet': null, 'DOGE:testnet': null,
        });
        assert.strictEqual(XChainVM.isAllocationMeterActive('regtest', 'BTC', 0), true);
        assert.strictEqual(XChainVM.isAllocationMeterActive('mainnet', 'BTC', 982199), false);
        assert.strictEqual(XChainVM.isAllocationMeterActive('mainnet', 'BTC', 982200), true);
        assert.strictEqual(XChainVM.isAllocationMeterActive('testnet', 'BTC', 168719), false);
        assert.strictEqual(XChainVM.isAllocationMeterActive('testnet', 'BTC', 168720), true);
        assert.strictEqual(XChainVM.isAllocationMeterActive('unknown', 'BTC', 0), false);
        const code = 'var a={p:1}, f=()=>1;';
        assert.strictEqual(meterCode(code), meterCode(code, { meterAllocations: false }));
        assert.notStrictEqual(meterCode(code), meterCode(code, { meterAllocations: true }));
    });

    it('charges object slots and every closure creation statically', async function () {
        const n = 200;
        const objects = `var a=[];for(var i=0;i<${n};i++)a.push({p:i,q:i,r:i,s:i,t:i,u:i,v:i,w:i});return a.length;`;
        const closures = `var a=[];for(var i=0;i<${n};i++)a.push(()=>i);return a.length;`;
        const [objOn, objOff, fnOn, fnOff] = await Promise.all([
            run(objects, 'regtest'), run(objects, 'mainnet'),
            run(closures, 'regtest'), run(closures, 'mainnet'),
        ]);
        for (const result of [objOn, objOff, fnOn, fnOff])
            assert.strictEqual(result.success, true, result.error);
        assert.ok(objOn.gasUsed - objOff.gasUsed >= n *
            (costs.ALLOCATION_BASE_GAS + 8 * costs.ALLOCATION_SLOT_GAS));
        assert.ok(fnOn.gasUsed - fnOff.gasUsed >= n * costs.CLOSURE_GAS);
    });

    it('charges hoisted declarations when their scope is entered', function () {
        const source = 'function outer(){return 1;function unreachable(){}};outer();';
        const off = meterCode(source, { meterAllocations: false });
        const on = meterCode(source, { meterAllocations: true });
        assert.ok(!off.includes(`__gas(${costs.CLOSURE_GAS})`));
        const charges = Array.from(on.matchAll(new RegExp(`__gas\\(${costs.CLOSURE_GAS}\\)`, 'g')));
        assert.strictEqual(charges.length, 2);
        assert.ok(charges[0].index < on.indexOf('function outer'));
        assert.ok(charges[1].index < on.indexOf('return 1'));
    });
});

describe('static allocation and closure meter gate', function () {
    this.timeout(60000);

    it('preserves directive prologues and anonymous function names', async function () {
        const source = `'use strict';function declared(){};var foo=()=>1;foo.name;`;
        const metered = meterCode(source, { meterAllocations: true });
        assert.ok(metered.indexOf("'use strict';") < metered.indexOf(`__gas(${costs.CLOSURE_GAS})`));
        const strictBody = `'use strict';var o=Object.freeze({});` +
            `try{o.x=1;return 'wrote';}catch(e){return 'threw';}`;
        const nameBody = `for(var foo=()=>1,i=0;i<1;i++){} ` +
            `function g(x=()=>1){return x.name;}return foo.name+'|'+g();`;
        const [strictResult, nameResult] = await Promise.all([
            run(strictBody, 'regtest'), run(nameBody, 'regtest'),
        ]);
        assert.strictEqual(strictResult.returnValue, '"threw"');
        assert.strictEqual(nameResult.returnValue, '"foo|x"');
    });

    it('charges member writes, allocating builtins and non-list declarations', async function () {
        const bodies = [
            `function C(i){${wideFields}}var a=[];for(var i=0;i<20;i++)a.push(new C(i));`,
            `var a=[],n=0;for(var i=0;i<20;i++){${repeatedWrites}}`,
            `var a=[],p={};for(var i=0;i<1000;i++){a.push(Object.create(null));a.push(Object.create(p));}`,
            `function f(){}var a=[];for(var i=0;i<1000;i++){a.push(f.bind(null));a.push(a.values());}`,
            `var a=[];for(var i=0;i<1000;i++){if(1)function f(){return i;}a.push(f);}`,
        ];
        for (const body of bodies) {
            const [on, off] = await Promise.all([run(body + 'return 1;', 'regtest'),
                run(body + 'return 1;', 'mainnet')]);
            assert.strictEqual(on.success, true, on.error);
            assert.strictEqual(off.success, true, off.error);
            assert.ok(on.gasUsed > off.gasUsed, body.slice(0, 80));
        }
    });

    it('makes literal and closure gas ceilings bind before the 8 MB heap', async function () {
        const cases = [
            `var a=[];for(var i=0;i<100000;i++)a.push({p:i,q:i,r:i,s:i,t:i,u:i,v:i,w:i});`,
            `var a=[];for(var i=0;i<300000;i++)a.push(()=>i);`,
            `function C(i){${wideFields}}var a=[];for(var i=0;i<300000;i++)a.push(new C(i));`,
            `var a=[],n=0;for(var i=0;i<300000;i++){${repeatedWrites}}`,
            `var a=[],p={};for(var i=0;i<300000;i++)a.push(Object.create(p));`,
            `function f(){}var a=[];for(var i=0;i<300000;i++)a.push(f.bind(null));`,
            `var p=[],a=[];for(var i=0;i<300000;i++)a.push(p.values());`,
            `var a=[];for(var i=0;i<300000;i++){if(1)function f(){return i;}a.push(f);}`,
        ];
        for (const body of cases) {
            const result = await run(body + 'return 1;', 'regtest');
            assert.strictEqual(result.success, false);
            assert.match(result.error, /^out_of_gas:/, result.error);
            assert.strictEqual(result.gasUsed, 1000000);
        }
    });
});

describe('static allocation and closure meter gate', function () {
    this.timeout(60000);

    it('charges captured scope slots and arguments without changing results', async function () {
        const bodies = [
            'var fs=[];for(let j=0;j<3;j++)fs.push(()=>j);return fs.map(f=>f()).join();',
            'var fs=[];for(const k of [4,5])fs.push(()=>k);return fs.map(f=>f()).join();',
            'var r;try{throw 7}catch(e){r=()=>e}return r();',
            'var r;switch(1){case 1:let z=9;r=()=>z}return r();',
            'var r;{let b=3;r=()=>b}return r();',
            'function mk(x,{y}){var v=x+y;return w=>v+w}return mk(1,{y:2})(3);',
            'function g(){return arguments.length+arguments[1]}return g(1,2,3);',
            'function h(arguments){return arguments}return h(5);',
            'function k(){var arguments;return arguments.length}return k(1,2);',
            'var t=()=>(x=>x*2);return t()(21);',
        ];
        const expected = ['"0,1,2"', '"4,5"', '7', '9', '3', '6', '5', '5', '2', '42'];
        const results = await Promise.all(bodies.flatMap((body) =>
            [run(body, 'regtest'), run(body, 'mainnet')]));
        bodies.forEach((body, i) => {
            const on = results[2 * i], off = results[2 * i + 1];
            assert.strictEqual(on.success, true, body + ' ' + on.error);
            assert.strictEqual(off.success, true, body + ' ' + off.error);
            assert.strictEqual(on.returnValue, expected[i], body);
            assert.strictEqual(off.returnValue, expected[i], body);
            assert.ok(on.gasUsed > off.gasUsed, body);
        });
    });

    it('scales the entry charge with captured slots and actual argument count', function () {
        const vars = (n) => Array.from({ length: n }, (_, i) => `v${i}=1`).join(',');
        const charge = (n) => `__gas(${costs.ALLOCATION_BASE_GAS + costs.ALLOCATION_SLOT_GAS * n})`;
        // 40 vars, the function name and one slot for the receiver context.
        const wide = meterCode(`function mk(){var ${vars(40)};return ()=>v0}`, { meterAllocations: true });
        assert.ok(wide.includes(charge(42)), wide.slice(0, 200));
        const flat = meterCode(`function mk(){var ${vars(40)};return v0}`, { meterAllocations: true });
        assert.ok(!flat.includes(charge(42)));
        const args = meterCode('function g(){return arguments}', { meterAllocations: true });
        assert.ok(args.includes('__gas("g", arguments)'), args);
        const off = meterCode('function g(){return arguments}', { meterAllocations: false });
        assert.ok(!off.includes('"g"'));
    });

    it('partitions the compiled-code cache across the activation', async function () {
        const body = 'var a=[];for(var i=0;i<30000;i++)a.push({p:i,q:i,r:i,s:i,t:i,u:i,v:i,w:i});return a.length;';
        const vm = createVM({ maxCpuTimeMs: 30000 });
        vm.beginBlock();
        try {
            const off = await execute(vm, wrap(body), { network: 'mainnet', blockContext: BLOCK });
            const on = await execute(vm, wrap(body), { network: 'regtest', blockContext: BLOCK });
            assert.strictEqual(off.success, true, off.error);
            assert.strictEqual(on.success, false);
            assert.match(on.error, /^out_of_gas:/, on.error);
        } finally { vm.endBlock(); }
    });
});
