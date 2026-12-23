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
 * Sparse callback Array method metering gate.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const nodeVM = require('vm');
const runtime = require('../../src/index.js');
const { createVM, execute, XChainVM } = require('../fuzz/helpers/harness.js');
const harnessPart5 = require('../../src/index/runtime/harness_part_5.js');

const K = 100000;
const WALL_MS = 30000;
const LATE = { height: 100, timestamp: 4000000000, hash: 'abc123' };
const preArm = (extra) => ({ ...extra, blockContext: { ...LATE, timestamp: runtime.APPLY_LENGTH_METER_ACTIVATION.testnet - 1 } });
const wrap = (body) => `module.exports = function(xchain) { ${body} };`;
const METHODS = [
    ['every', 'function(){return true;}'],
    ['filter', 'function(){return true;}'],
    ['flatMap', 'function(v){return [v];}'],
    ['forEach', 'function(){}'],
    ['map', 'function(v){return v;}'],
    ['reduce', 'function(a,v){return a+v;},0'],
    ['reduceRight', 'function(a,v){return a+v;},0'],
    ['some', 'function(){return false;}'],
];
const FAILED_PROBE_RECEIVERS = [
    ['non-configurable accessor',
        `var reads=0,coercions=0,size={valueOf:function(){coercions++;return ${K};}},
        a=Object.freeze({get length(){reads++;return size;}});`,
        [1, 1]],
    ['non-extensible inherited accessor',
        `var reads=0,coercions=0,size={valueOf:function(){coercions++;return ${K};}},
        p={get length(){reads++;return size;}},a=Object.preventExtensions(Object.create(p));`,
        [1, 1]],
    ['non-configurable object value',
        `var reads=0,coercions=0,size={valueOf:function(){coercions++;return ${K};}},
        a=Object.freeze({length:size});`,
        [0, 1]],
];

// eslint-disable-next-line camelcase
async function sparse_callback_methods_are_charged_after_the_call(run, receiver) {
    const big = createVM({ gasCeiling: 10000000, maxCpuTimeMs: WALL_MS }); // regtest prices the K slots past 1M gas
    big.beginBlock(); try { for (const [method, args] of METHODS) {
        const body = `${receiver}Array.prototype.${method}.call(a,${args});return 1;`;
        const armed = await execute(big, wrap(body), { method: 'default', network: 'regtest', blockContext: LATE });
        const unarmed = await run(body, 'testnet', preArm({ gasCeiling: undefined }));
        assert.strictEqual(armed.success, true, `${method}: ${armed.error}`);
        assert.strictEqual(unarmed.success, true, `${method}: ${unarmed.error}`);
        assert.ok(armed.gasUsed >= unarmed.gasUsed + K - 10,
            `${method}: ${armed.gasUsed} vs ${unarmed.gasUsed}`);
    } } finally { big.endBlock(); }
}

function registerSparseScanCases(run) {
    it('charges every hole-skipping callback method on a sparse Array', async function () {
        await sparse_callback_methods_are_charged_after_the_call(
            run, `var a=new Array(${K});`);
    });

    it('charges every hole-skipping callback method on an array-like receiver', async function () {
        await sparse_callback_methods_are_charged_after_the_call(
            run, `var a={length:${K}};`);
    });

    for (const [name, receiver, call] of [
        ['some', `var a=new Array(${K});`, 'a.some(function(){return false;})'],
        ['flatMap', `var a=new Array(${K});`, 'a.flatMap(function(v){return [v];})'],
        ['array-like forEach', `var a={length:${K}};`,
            'Array.prototype.forEach.call(a,function(){})'],
    ]) {
        it(`${name}: a hostile loop ends in out_of_gas under the wall`, async function () {
            const t0 = Date.now();
            const r = await run(`${receiver}for(;;){${call};}`, 'regtest');
            assert.strictEqual(r.success, false, name);
            assert.match(r.error, /^out_of_gas:/, `${name}: ${r.error}`);
            assert.ok(Date.now() - t0 < WALL_MS, name);
        });
    }

    it('charges a sparse scan even when the callback throws and the contract catches it', async function () {
        const body = `var a=new Array(${K});a[${K - 1}]=1;for(;;){
            try{a.forEach(function(){throw new Error('stop');});}catch(e){}
        }`;
        const r = await run(body, 'regtest');
        assert.strictEqual(r.success, false);
        assert.match(r.error, /^out_of_gas:/, r.error);
    });
}

function registerNetworkCases(run) {
    it('leaves the legacy flat charge on unknown and pre-arm testnet blocks and meters mainnet from genesis', async function () {
        const body = `var a=new Array(${K});a.some(function(){return false;});return 1;`;
        const gas = {};
        for (const network of ['testnet', undefined, 'unknown', 'mainnet']) {
            const r = await run(body, network, network === 'testnet' ? preArm({ gasCeiling: undefined }) : { gasCeiling: undefined });
            assert.strictEqual(r.success, true, `${network}: ${r.error}`);
            gas[String(network)] = r.gasUsed;
        }
        assert.strictEqual(gas.undefined, gas.unknown);
        assert.ok(gas.mainnet >= gas.testnet + K - 10, `mainnet ${gas.mainnet} vs ${gas.testnet}`);
    });
}
async function verifyFailedProbeCases(run) {
    for (const [receiver, setup, expected] of FAILED_PROBE_RECEIVERS) {
        for (const [method, args] of METHODS) {
            const body = `${setup}var result=Array.prototype.${method}.call(a,${args});
                return [reads,coercions,Array.isArray(result)?result.length:result];`;
            const armed = await run(body, 'regtest');
            const unarmed = await run(body, 'testnet', preArm());
            assert.strictEqual(armed.success, false, `${receiver} ${method}`);
            assert.match(armed.error, /^out_of_gas:/, `${receiver} ${method}: ${armed.error}`);
            assert.strictEqual(unarmed.success, true, `${receiver} ${method}: ${unarmed.error}`);
            assert.deepStrictEqual(JSON.parse(unarmed.returnValue).slice(0, 2), expected,
                `${receiver} ${method}`);
        }
    }
}

function registerFailedProbeCases(run) {
    it('fails closed when the temporary length probe cannot be installed', async function () {
        await verifyFailedProbeCases(run);
    });

    it('charges a failed accessor probe without an extra read or coercion', function () {
        const context = nodeVM.createContext({});
        const source = `
            var charged = 0;
            var __applyLengthMeterOn = true;
            var __hasOwn = Object.prototype.hasOwnProperty;
            var __getOwnDesc = Object.getOwnPropertyDescriptor;
            var __getProto = Object.getPrototypeOf;
            var __defProp = Object.defineProperty;
            var __allocGas = function(n) { charged += n; };
            var __lockMethod = function(o, k, fn) {
                Object.defineProperty(o, k, {value:fn,writable:false,configurable:false});
            };
            ${sparseCallbackHarnessFragment()}
            var K = ${K};
            var run = function(inherited) {
                charged = 0;
                var reads = 0, coercions = 0;
                var size = {valueOf:function(){coercions++;return K;}};
                var proto = {get length(){reads++;return size;}};
                var receiver = inherited ? Object.preventExtensions(Object.create(proto)) : {};
                if (!inherited) Object.defineProperty(receiver,'length',{
                    get:function(){reads++;return size;},configurable:false
                });
                Array.prototype.forEach.call(receiver,function(){});
                return [charged,reads,coercions];
            };
            var ownResult = run(false);
            var inheritedResult = run(true);`;
        nodeVM.runInContext(source, context);
        assert.deepStrictEqual(Array.from(context.ownResult), [Number.MAX_SAFE_INTEGER, 1, 1]);
        assert.deepStrictEqual(Array.from(context.inheritedResult),
            [Number.MAX_SAFE_INTEGER, 1, 1]);
    });
}

function sparseCallbackHarnessFragment() {
    const start = harnessPart5.indexOf('    if (__applyLengthMeterOn) {');
    const end = harnessPart5.indexOf('        var __fnProto', start);
    assert.ok(start >= 0 && end > start, 'sparse callback harness fragment');
    return harnessPart5.slice(start, end) + '    }\n';
}

function registerProxyProbeCase() {
    it('charges the native scan when a Proxy reports a smaller length descriptor', function () {
        const context = nodeVM.createContext({});
        const source = `
            var charged = 0;
            var __applyLengthMeterOn = true;
            var __hasOwn = Object.prototype.hasOwnProperty;
            var __getOwnDesc = Object.getOwnPropertyDescriptor;
            var __getProto = Object.getPrototypeOf;
            var __defProp = Object.defineProperty;
            var __allocGas = function(n) { charged += n; };
            var __lockMethod = function(o, k, fn) {
                Object.defineProperty(o, k, {value:fn,writable:false,configurable:false});
            };
            ${sparseCallbackHarnessFragment()}
            var K = ${K};
            var results = [];
            [true,false].forEach(function(configurable) {
                charged = 0;
                var target = {};
                Object.defineProperty(target,'length',{
                    value:1,writable:true,enumerable:true,configurable:configurable
                });
                var receiver = new Proxy(target, {
                    getOwnPropertyDescriptor:function(t,k) {
                        if (k === 'length') return {
                            value:1,writable:true,enumerable:true,configurable:configurable
                        };
                        return Object.getOwnPropertyDescriptor(t,k);
                    },
                    get:function(t,k,r) { return k === 'length' ? K : Reflect.get(t,k,r); },
                    has:function() { return false; }
                });
                Array.prototype.some.call(receiver,function(){return false;});
                results.push([charged,Object.getOwnPropertyDescriptor(target,'length').value]);
            });`;
        nodeVM.runInContext(source, context);
        assert.ok(context.results[0][0] >= Number.MAX_SAFE_INTEGER);
        assert.ok(context.results[1][0] >= K);
        assert.deepStrictEqual(Array.from(context.results, (row) => Array.from(row)),
            [[context.results[0][0], 1], [K, 1]]);
    });
}

function registerDescriptorlessProxyProbeCase() {
    it('charges a virtual Proxy length with no reported descriptor', function () {
        const context = nodeVM.createContext({});
        const source = `
            var charged = 0;
            var __applyLengthMeterOn = true;
            var __hasOwn = Object.prototype.hasOwnProperty;
            var __getOwnDesc = Object.getOwnPropertyDescriptor;
            var __getProto = Object.getPrototypeOf;
            var __defProp = Object.defineProperty;
            var __allocGas = function(n) { charged += n; };
            var __lockMethod = function(o, k, fn) {
                Object.defineProperty(o, k, {value:fn,writable:false,configurable:false});
            };
            ${sparseCallbackHarnessFragment()}
            var K = ${K};
            var plain = {};
            Array.prototype.some.call(plain,function(){return false;});
            var plainResult = [charged,Object.prototype.hasOwnProperty.call(plain,'length')];
            charged = 0;
            var target = {};
            var receiver = new Proxy(target, {
                getOwnPropertyDescriptor:function(t,k) {
                    if (k === 'length') return undefined;
                    return Object.getOwnPropertyDescriptor(t,k);
                },
                get:function(t,k,r) { return k === 'length' ? K : Reflect.get(t,k,r); },
                has:function() { return false; }
            });
            Array.prototype.some.call(receiver,function(){return false;});
            var result = [charged,Object.prototype.hasOwnProperty.call(target,'length')];`;
        nodeVM.runInContext(source, context);
        assert.deepStrictEqual(Array.from(context.plainResult), [0, false]);
        assert.deepStrictEqual(Array.from(context.result), [Number.MAX_SAFE_INTEGER, false]);
    });
}

function registerBypassedProbeWriteCases() {
    it('preserves callback writes when a Proxy bypasses the temporary length getter', function () {
        const context = nodeVM.createContext({});
        const source = `
            var charged = 0;
            var __applyLengthMeterOn = true;
            var __hasOwn = Object.prototype.hasOwnProperty;
            var __getOwnDesc = Object.getOwnPropertyDescriptor;
            var __getProto = Object.getPrototypeOf;
            var __defProp = Object.defineProperty;
            var __allocGas = function(n) { charged += n; };
            var __lockMethod = function(o, k, fn) {
                Object.defineProperty(o, k, {value:fn,writable:false,configurable:false});
            };
            ${sparseCallbackHarnessFragment()}
            var run = function(inherited) {
                charged = 0;
                var proto = inherited ? {length:1} : Object.prototype;
                var target = Object.create(proto);
                if (!inherited) Object.defineProperty(target,'length',{
                    value:1,writable:true,configurable:true
                });
                target[0] = 3;
                var receiver = new Proxy(target, {
                    get:function(t,k,r) { return k === 'length' ? 1 : Reflect.get(t,k,r); }
                });
                Array.prototype.forEach.call(receiver,function() { receiver.length = 7; });
                return [charged,target.length,
                    Object.prototype.hasOwnProperty.call(target,'length')];
            };
            var ownResult = run(false);
            var inheritedResult = run(true);`;
        nodeVM.runInContext(source, context);
        assert.deepStrictEqual(Array.from(context.ownResult), [Number.MAX_SAFE_INTEGER, 7, true]);
        assert.deepStrictEqual(Array.from(context.inheritedResult),
            [Number.MAX_SAFE_INTEGER, 7, true]);
    });
}

function registerThrowingRestoreCase() {
    it('charges when a Proxy throws while restoring the temporary length probe', function () {
        const context = nodeVM.createContext({}), source = `
            var charged=0,__applyLengthMeterOn=true,__hasOwn=Object.prototype.hasOwnProperty,
                __getOwnDesc=Object.getOwnPropertyDescriptor,__getProto=Object.getPrototypeOf,
                __defProp=Object.defineProperty,__allocGas=function(n){charged+=n;};
            var __lockMethod=function(o,k,fn){Object.defineProperty(o,k,
                {value:fn,writable:false,configurable:false});};
            ${sparseCallbackHarnessFragment()}
            var definitions=0,target={length:${K}},receiver=new Proxy(target, {
                get:function(t,k,r) { return k === 'length' ? ${K} : Reflect.get(t,k,r); },
                has:function(){return false;}, defineProperty:function(t,k,d) {definitions++;
                    if(definitions>1)throw new Error('restore blocked');return Reflect.defineProperty(t,k,d);}
            }),error;
            try{Array.prototype.forEach.call(receiver,function(){});}catch(e){error=e.message;}`;
        nodeVM.runInContext(source, context);
        assert.deepStrictEqual([context.error,context.definitions,context.charged],
            ['restore blocked',2,Number.MAX_SAFE_INTEGER]);
    });
}

function registerActivationCase(run) {
    it('reads and coerces an accessor-backed length only once', async function () {
        for (const [method, args] of METHODS) {
            const body = `var reads=0,coercions=0,size={valueOf:function(){coercions++;return ${K};}},
                a={get length(){reads++;return size;}};
                Array.prototype.${method}.call(a,${args});return [reads,coercions];`;
            const armed = await run(body, 'regtest');
            const unarmed = await run(body, 'testnet', preArm());
            assert.strictEqual(unarmed.success, true, `${method}: ${unarmed.error}`);
            if (method === 'map') { assert.match(armed.error, /^out_of_gas/); continue; } // K result slots cost more
            assert.strictEqual(armed.success, true, `${method}: ${armed.error}`);
            assert.deepStrictEqual([JSON.parse(armed.returnValue), armed.returnValue], [[1, 1], unarmed.returnValue], method);
            assert.ok(armed.gasUsed >= unarmed.gasUsed + K - 10,
                `${method}: ${armed.gasUsed} vs ${unarmed.gasUsed}`);
        }
    });

    it('restores the length accessor before callbacks run', async function () {
        const body = `var reads=0,a={0:7,get length(){reads++;return 1;}};
            var value=Array.prototype.map.call(a,function(v){return [v,a.length,reads];})[0];
            return [reads,value];`;
        const armed = await run(body, 'regtest');
        const unarmed = await run(body, 'testnet', preArm());
        assert.strictEqual(armed.success, true, armed.error);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), [2, [7, 1, 2]]);
        assert.strictEqual(armed.returnValue, unarmed.returnValue);
    });

    it('uses the apply-length activation without changing native results', async function () {
        const body = `var a=new Array(4);a[2]=7;return [
            a.map(function(v){return v+1;}).join(','),
            a.filter(function(v){return v>0;}).join(','),
            a.reduce(function(s,v){return s+v;},0)
        ];`;
        const armed = await run(body, 'regtest');
        const unarmed = await run(body, 'testnet', preArm());
        assert.strictEqual(armed.success, true, armed.error);
        assert.deepStrictEqual(JSON.parse(armed.returnValue), [',,8,', '7', 7]);
        assert.deepStrictEqual(armed.returnValue, unarmed.returnValue);

        const activation = runtime.APPLY_LENGTH_METER_ACTIVATION;
        const saved = activation.regtest;
        activation.regtest = null;
        try { // regtest's allocation meter prices the receiver and callback, so the call is compared alone
            const setup = `var a=new Array(${K});var cb=function(){return false;};`, call = (n, x) => run(setup + 'a.some(cb);return 1;', n, x);
            const callGas = async (n, x) => (await call(n, x)).gasUsed - (await run(setup + 'return 1;', n, x)).gasUsed;
            const legacy = await callGas('testnet', preArm({ gasCeiling: undefined })); assert.ok(legacy > 0, String(legacy));
            assert.strictEqual(await callGas('regtest', { gasCeiling: undefined }), legacy);
        } finally {
            activation.regtest = saved;
        }
    });
}

function sparseCallbackMeteringSuite() {
    this.timeout(120000);

    let vm, oni;
    beforeEach(function () {
        oni = runtime.OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION.regtest; runtime.OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION.regtest = null;
        vm = createVM({ gasCeiling: 1000000, maxCpuTimeMs: WALL_MS }); vm.beginBlock();
    });
    afterEach(function () { runtime.OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION.regtest = oni; if (vm && vm.endBlock) vm.endBlock(); });

    const run = (body, network, extra) => execute(vm, wrap(body), {
        method: 'default', network, blockContext: LATE, ...extra,
    });
    registerSparseScanCases(run);
    registerNetworkCases(run);
    registerFailedProbeCases(run);
    registerProxyProbeCase();
    registerDescriptorlessProxyProbeCase();
    registerBypassedProbeWriteCases();
    registerThrowingRestoreCase();
    registerActivationCase(run);
}

(XChainVM ? describe : describe.skip)(
    'sparse callback Array method metering gate', sparseCallbackMeteringSuite);
