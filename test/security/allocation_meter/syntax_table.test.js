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
 * The allocation meter refuses every form its closed syntax table does not name
 *
 * At deploy (validateSyntax with enforceAllocationSyntax) and at run time for
 * stored code (meterCode under meterAllocations), with one fixed error and one
 * fixed charge. Without the gate the same sources meter and validate exactly
 * as before.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const acorn = require('acorn');
const walk = require('acorn-walk');
const { meterCode } = require('../../../src/metering.js');
const { validateSyntax } = require('../../../src/syntax.js');
const {
    ALLOCATION_SYNTAX_ROWS, ALLOCATION_SYNTAX_REFUSAL, AllocationSyntaxError, findUnsupported,
} = require('../../../src/metering/allocation_syntax.js');
const { ALLOCATION_SLOT_GAS, ALLOCATION_SYNTAX_REFUSAL_GAS } = require('../../../src/metering/allocation_costs.js');
const { ALLOWED_BUILTINS } = require('../../../src/index/armed_harness/allocation_surface/wrapper.js');
const { PRICE_TABLE } = require('../../../src/index/armed_harness/allocation_surface/price_table.js');
const {
    NATIVE_DATA_CLASSES, NATIVE_DATA_KINDS, kindKeysSource,
} = require('../../../src/index/armed_harness/allocation_surface/native_data_properties.js');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');

const ARMED = { meterAllocations: true, nativeStackTerminal: true, meterToNumber: true,
    specEvalOrder: true, meterCallSpread: true, meterRestPattern: true };
const UNARMED = Object.assign({}, ARMED, { meterAllocations: false });
const BLOCK = { height: 0, timestamp: 1900000000, hash: 'allocation-syntax' };
const wrap = (body) => 'module.exports=function(){' + body + '};';

// Forms the table refuses, each in a contract that is otherwise ordinary.
const REFUSED = {
    'super property write': 'var m={m(){super.length=1e7;return this}}.m;return m.call([]).length',
    'super index write': 'var m={m(){super[5]=1;return this}}.m;return 1',
    'super index read': 'var m={m(){return super[0]}}.m;return 1',
    'super member in a pattern': 'var m={m(){[super[1000]]=[];return this}}.m;return 1',
    'super update': 'var m={m(){super.x++;return this}}.m;return 1',
    'super compound write': 'var m={m(){super.x+=1;return this}}.m;return 1',
    'delete through super': 'var m={m(){return delete super.x}}.m;return 1',
    'named member in an object pattern': 'var o={};({x:o.a}={x:1});return o.a',
    'member in an array pattern': 'var o={};[o.a,o.b]=[1,2];return o.a',
    'member under a default': 'var o={};[o.a=1]=[];return o.a',
    'member under a rest': 'var o={};[...o.a]=[1];return o.a',
    'member for-of head': 'var o={};for(o.x of [1,2]);return o.x',
    'member for-in head': 'var o={};for(o.x in {a:1});return o.x',
    'pattern with a member for-of head': 'var o={};for([o.x] of [[1]]);return o.x',
    'new.target': 'function F(){return new.target}return typeof F()',
    'BigInt literal': 'return String(1n)',
    'debugger': 'debugger;return 1',
};

// Ordinary forms the table names, with what each returns.
const ACCEPTED = {
    'compound member write': ['var o={x:1};o.x+=2;o["y"]=3;return o.x+o.y', 6],
    'update on a member': ['var o={x:1};o.x++;--o.x;o.y++;return o.x', 1],
    'patterns of names': ['var [a,{b,c:[d]},...e]=[1,{b:2,c:[3]},4,5];var f,g;[f,g]=[a,b];return a+b+d+e.length+f+g', 11],
    'for heads of names': ['var s=0,k,v,o={a:1,b:2};for(k in o)s+=o[k];for(v of [3,4])s+=v;for(const [x] of [[5]])s+=x;return s', 15],
    'classes calling super': ['class A{f(){return 2}}class B extends A{constructor(){super();this.y=1}f(){return super.f()+this.y}}return new B().f()', 3],
    'templates, spreads, closures': ['var a=[1,2],f=(x)=>x*2;return `${f(a[0])}`+[...a,...a].length+Object.keys({...{p:1}}).length', '241'],
};

function refusedFormCases() {
    for (const [name, body] of Object.entries(REFUSED)) {
        it('refuses ' + name + ' at deploy and in the meter, and nowhere without the gate', function () {
            const code = wrap(body);
            assert.throws(() => meterCode(code, ARMED), (e) => e instanceof AllocationSyntaxError &&
                e.message === ALLOCATION_SYNTAX_REFUSAL);
            assert.doesNotThrow(() => meterCode(code, UNARMED));
            const verdict = validateSyntax(code, { enforceAllocationSyntax: true });
            assert.strictEqual(verdict.valid, false, name);
            assert.deepStrictEqual(validateSyntax(code, { enforceAllocationSyntax: false }), validateSyntax(code));
        });
    }
}

function syntaxTableShapeCases() {
    it('names every acorn node type it does not refuse, and refuses every other', function () {
        const known = Object.keys(walk.base);
        const rows = Object.keys(ALLOCATION_SYNTAX_ROWS);
        assert.deepStrictEqual(rows.filter((t) => !known.includes(t)), [], 'rows the parser has no node for');
        const unnamed = known.filter((t) => !rows.includes(t)).sort();
        // Each one is refused wherever it appears.
        for (const type of unnamed) {
            const ast = acorn.parse('x;', { ecmaVersion: 2020 });
            ast.body[0].expression = { type, start: 0, end: 1 };
            assert.notStrictEqual(findUnsupported(ast), null, type);
        }
    });

    it('refuses a node type, a slot, a field or an operator it does not name', function () {
        const base = () => acorn.parse('a.b = c + 1;', { ecmaVersion: 2020 });
        assert.strictEqual(findUnsupported(base()), null);
        let ast = base(); ast.body[0].expression.right = { type: 'FutureExpression', start: 0, end: 1 };
        assert.deepStrictEqual(findUnsupported(ast), { type: 'FutureExpression', key: 'right' });
        ast = base(); ast.body[0].expression.right.extra = { type: 'Identifier', name: 'x' };
        assert.deepStrictEqual(findUnsupported(ast), { type: 'BinaryExpression', key: 'extra' });
        ast = base(); ast.body[0].expression.right.operator = '|>';
        assert.deepStrictEqual(findUnsupported(ast), { type: 'BinaryExpression', key: 'operator' });
        ast = base(); ast.body[0].expression.operator = '&&=';
        assert.deepStrictEqual(findUnsupported(ast), { type: 'AssignmentExpression', key: 'operator' });
        ast = base(); ast.body[0].expression.left.object = { type: 'Super', start: 0, end: 1 };
        assert.notStrictEqual(findUnsupported(ast), null);
    });
}

describe('allocation meter: closed syntax table', function () {
    this.timeout(120000);

    refusedFormCases();
    syntaxTableShapeCases();

    for (const [name, [body, expected]] of Object.entries(ACCEPTED)) {
        it('meters ' + name + ' under the gate', async function () {
            const code = wrap(body);
            assert.strictEqual(findUnsupported(acorn.parse(code, { ecmaVersion: 2020 })), null);
            assert.deepStrictEqual(validateSyntax(code, { enforceAllocationSyntax: true }), { valid: true });
            const vm = createVM();
            vm.beginBlock();
            try {
                const r = await execute(vm, code, { network: 'regtest', blockContext: BLOCK });
                assert.strictEqual(r.error, null, name);
                assert.strictEqual(JSON.parse(r.returnValue), expected);
            } finally { vm.endBlock(); }
        });
    }

    it('ends stored code it refuses with one error and one fixed charge, the same every run', async function () {
        const ends = [];
        for (const body of [REFUSED['super property write'], REFUSED['member for-of head']]) {
            for (let i = 0; i < 2; i++) {
                const vm = createVM();
                vm.beginBlock();
                try {
                    const r = await execute(vm, wrap(body), { network: 'regtest', blockContext: BLOCK });
                    ends.push([body.length, r.success, r.error, r.gasUsed]);
                } finally { vm.endBlock(); }
            }
        }
        for (const [, success, error] of ends) {
            assert.strictEqual(success, false);
            assert.strictEqual(error, 'error: banned syntax: ' + ALLOCATION_SYNTAX_REFUSAL);
        }
        assert.strictEqual(ends[0][3], ends[1][3]);
        assert.strictEqual(ends[2][3], ends[3][3]);
        assert.ok(ends[0][3] >= ALLOCATION_SYNTAX_REFUSAL_GAS);
    });

    it('runs the refused forms unchanged where the gate is off', async function () {
        const vm = createVM();
        vm.beginBlock();
        try {
            const r = await execute(vm, wrap(REFUSED['member for-of head']), { network: 'mainnet', blockContext: BLOCK });
            assert.strictEqual(r.error, null);
            assert.strictEqual(JSON.parse(r.returnValue), 2);
        } finally { vm.endBlock(); }
    });
});

describe('allocation meter: closed built-in list', function () {
    this.timeout(120000);

    it('allows only the table rows it does not refuse', function () {
        const denied = [...PRICE_TABLE].filter(([, e]) => e.deny).map(([p]) => p).sort();
        assert.deepStrictEqual(denied, ['globalThis.Object.isFrozen', 'globalThis.Object.isSealed']);
        assert.strictEqual(ALLOWED_BUILTINS.length, PRICE_TABLE.size - denied.length);
    });

    it('replaces every refused built-in with its own thrower before contract code runs', async function () {
        const vm = createVM();
        vm.beginBlock();
        try {
            for (const call of ['Object.isFrozen({})', 'Object.isSealed("")', 'Object.isFrozen.call(null, {})']) {
                const r = await execute(vm, wrap('return ' + call), { network: 'regtest', blockContext: BLOCK });
                assert.match(String(r.error), /this built-in function is not available/, call);
            }
            const shape = await execute(vm, wrap('return [Object.isFrozen===Object.isSealed,' +
                'Object.isFrozen.name,Object.isSealed.length,Object.isFrozen.toString().length>0]'),
                { network: 'regtest', blockContext: BLOCK });
            assert.deepStrictEqual(JSON.parse(shape.returnValue), [false, 'isFrozen', 1, true]);
        } finally { vm.endBlock(); }
    });

    it('keeps them where the gate is off', async function () {
        const vm = createVM();
        vm.beginBlock();
        try {
            const r = await execute(vm, wrap('return [typeof (function(){}).bind(), Object.isFrozen({})]'),
                { network: 'mainnet', blockContext: BLOCK });
            assert.strictEqual(r.error, null);
            assert.deepStrictEqual(JSON.parse(r.returnValue), ['function', false]);
        } finally { vm.endBlock(); }
    });
});

describe('allocation meter: native data properties', function () {
    this.timeout(120000);

    it('names one read class for every own key of every value kind a contract can make', async function () {
        for (const [kind, , keys] of NATIVE_DATA_KINDS)
            for (const key of Object.keys(keys)) assert.ok(NATIVE_DATA_CLASSES.includes(keys[key]), kind + '.' + key);
        for (const network of ['regtest', 'mainnet']) {
            const vm = createVM();
            vm.beginBlock();
            try {
                const r = await execute(vm, kindKeysSource(), { network, blockContext: BLOCK });
                assert.strictEqual(r.error, null, network + ': ' + r.error);
                const live = JSON.parse(JSON.parse(r.returnValue));
                for (const [kind, , keys] of NATIVE_DATA_KINDS) {
                    const listed = Object.keys(keys).concat(live[kind].includes('<index>') ? ['<index>'] : []);
                    assert.deepStrictEqual(live[kind].slice().sort(), listed.sort(), network + ' ' + kind);
                }
            } finally { vm.endBlock(); }
        }
    });

    it('stores a bound name once, so reading it in a retaining loop ends on gas', async function () {
        const vm = createVM({ gasCeiling: 1000000 });
        vm.beginBlock();
        try {
            const reads = new Array(40).fill('f.name').join(',');
            const src = 'var a=globalThis.k=[],f=function(){};for(var j=0;j<60;j++)f=f.bind();' +
                'if(f.name.length!==361)return 0;for(;;)a.push([' + reads + '])';
            const r = await execute(vm, wrap(src), { network: 'regtest', blockContext: BLOCK });
            assert.match(String(r.error), /^out_of_gas/);
        } finally { vm.endBlock(); }
    });
});

describe('allocation meter: stores and slots the rewrites charge', function () {
    const gasOf = (code, opts) => {
        const out = meterCode(wrap(code), opts);
        return ((typeof out === 'string' ? out : out.code).match(/__gas\((\d+)\)/g) || [])
            .reduce((n, g) => n + Number(/\d+/.exec(g)[0]), 0);
    };

    it('charges what an operator stores, and nothing for the operation, only under the gate', function () {
        // The code lines only: the preserved source text the ToString rule records is skipped.
        const text = (code, opts) => { const out = meterCode(wrap(code), opts);
            return (typeof out === 'string' ? out : out.code).split('\n').filter((l) => !l.includes('__objspreadmeter([[')).join('\n'); };
        // The charge right before each helper call: a store to a member.
        const rows = [['z=x-y', []], ['z=x-y-y', []], ['z*=y', []], ['z++', []], ['y=z++', []], ['o.a-=1', [9]], ['o.b++', [9]]];
        for (const [form, charges] of rows) {
            const code = 'var x=1.5,y=2.5,z=0,o={};' + form;
            const armed = [...text(code, ARMED).matchAll(/__gas\((\d+)\), __setconcatL\(/g)].map((m) => Number(m[1]));
            assert.deepStrictEqual(armed, charges, form);
            assert.doesNotMatch(text(code, UNARMED), /__gas\(\d+\), __setconcatL\(/, form);
        }
    });

    it('charges an index key in a literal for the elements up to it', function () {
        const plain = gasOf('return {0:1,a:1}', ARMED);
        assert.strictEqual(gasOf('return {0:1,300:1}', ARMED) - plain, ALLOCATION_SLOT_GAS * 300);
        assert.strictEqual(gasOf('return {0:1,"300":1}', ARMED) - plain, ALLOCATION_SLOT_GAS * 300);
        assert.strictEqual(gasOf('return {0:1,1e9:1}', ARMED) - plain, ALLOCATION_SLOT_GAS * (1025 * 2 - 1));
        assert.strictEqual(gasOf('return {0:1,300:1}', UNARMED), gasOf('return {0:1,a:1}', UNARMED));
    });
});

