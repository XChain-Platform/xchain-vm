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
const acorn = require('acorn');
const { meterCode } = require('../../../src/metering.js');
const { SLOTS_PER_UNIT } = require('../../../src/metering/frame_weight.js');
const { HELPER_SET } = require('../../../src/metering/reserved_identifiers.js');
const { POSITIONS, position } = require('../../determinism/native_depth/helpers/syntax_positions.js');

const ARMED = { specEvalOrder: true, meterCallSpread: true, meterRestPattern: true, nativeStackTerminal: true, meterToNumber: true, meterAllocations: true };
const DEPTH = { ...ARMED, nativeDepth: true };
// Whatever the engine compiles into a frame of its own, whichever pass wrote it.
const BODIES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'StaticBlock', 'PropertyDefinition']);

const kids = (node) => Object.entries(node).filter(([key]) => key !== 'loc').flatMap(([, value]) => value).filter((value) => value && typeof value.type === 'string');

// The weight a body takes before anything else of it runs, or undefined.
function weightOf(node) {
    const list = node.type === 'Program' ? node.body : node.body && node.body.body;
    if (!Array.isArray(list)) return undefined;
    const at = list.findIndex((statement) => statement.type === 'VariableDeclaration' && statement.declarations[0].init &&
        statement.declarations[0].init.type === 'CallExpression' && statement.declarations[0].init.callee.name === '__depth_enter');
    const early = list.slice(0, at).some((statement) => statement.type !== 'ExpressionStatement' || (statement.expression.type !== 'Literal' &&
        !(node.type === 'Program' && ['__gas', '__objspreadmeter'].includes(statement.expression.callee.name))));
    return at < 0 || early || (node.type !== 'Program' && list.length !== at + 2) ? undefined : list[at].declarations[0].init.arguments[0].value;
}

// A parameter list runs before the guard, so beside one it may only bind.
const bindsOnly = (node) => (node.params || []).every((param) => param.type === 'Identifier' || (param.type === 'AssignmentPattern' &&
    param.left.type === 'Identifier' && (param.right.type === 'Literal' || param.right.operator === 'void')));

// A body with no weight of its own is covered only while the body around it waits for it: it
// is called where it stands, or handed to a harness step, which keeps nothing.
const runsAtOnce = (parent, body) => parent.type === 'CallExpression' && (parent.callee === body ||
    (parent.arguments.includes(body) && parent.callee.type === 'Identifier' && HELPER_SET.has(parent.callee.name)));

/**
 * Walk metered text and name every body whose frame no weight covers. The registers a frame
 * holds are counted here from the argument lists alone, apart from the weigher: each list
 * that is being filled or called, with the lists of the unguarded bodies it runs.
 */
function uncovered(text) {
    const faults = [], seen = { guarded: 0, unguarded: 0 };
    const at = (node) => text.slice(node.start, node.start + 60).replace(/\s+/g, ' ');
    function below(parent, kid, held) {
        if (BODIES.has(kid.type) && weightOf(kid) === undefined && !runsAtOnce(parent, kid)) faults.push('no weight: ' + at(kid));
        return need(kid, held);
    }
    // The most registers held at once below node, which starts with held of them.
    function need(node, held) {
        if (BODIES.has(node.type)) return inBody(node, held);
        if (node.type.startsWith('Class') && node.superClass && !node.body.body.some((member) => member.kind === 'constructor')) faults.push('no constructor: ' + at(node));
        const list = node.type === 'CallExpression' || node.type === 'NewExpression' ? node.arguments : [];
        return kids(node).reduce((most, kid) => {
            const index = list.indexOf(kid);
            const under = index < 0 ? 0 : BODIES.has(kid.type) ? list.length : index;
            return Math.max(most, below(node, kid, held + under));
        }, held + list.length);
    }
    function inBody(node, held) {
        const weight = weightOf(node);
        if (weight === undefined) { seen.unguarded++; return kids(node).reduce((most, kid) => Math.max(most, below(node, kid, held)), held); }
        seen.guarded++;
        if (!bindsOnly(node)) faults.push('parameters run outside the guard: ' + at(node));
        const most = kids(node).reduce((top, kid) => Math.max(top, below(node, kid, 0)), 0);
        if (typeof weight !== 'number' || most >= SLOTS_PER_UNIT * (weight + 1)) faults.push(most + ' registers under weight ' + weight + ': ' + at(node));
        return held;
    }
    const ast = acorn.parse(text, { ecmaVersion: 2022 });
    if (weightOf(ast) === undefined) faults.push('no weight: the top level');
    inBody(ast, 0);
    return { faults, seen };
}

const WIDTHS = [0, 24, 60, 1000];

describe('metered output under the native depth rule', function () {
    this.timeout(60000);

    it('holds no body without a guard whose frame the guard around it does not weigh', function () {
        const seen = { guarded: 0, unguarded: 0 };
        for (const name of Object.keys(POSITIONS)) for (const width of WIDTHS) {
            const found = uncovered(meterCode(position(name, width, 3), DEPTH));
            assert.deepStrictEqual(found.faults, [], name + ' ' + width);
            seen.guarded += found.seen.guarded; seen.unguarded += found.seen.unguarded;
        }
        // Only a parameter list that runs code is moved into a body of its own: at least one position a width.
        assert.ok(seen.guarded > 1000 && seen.unguarded >= 5 * WIDTHS.length, JSON.stringify(seen));
    });

    it('covers top-level code and default constructors', function () {
        const wide = '0,'.repeat(1000);
        for (const source of ['var a=1*F(' + wide + '1)', 'class A{} class B extends A{} new B(1*F(' + wide + '1))', '"use strict";var a=2;a-=F(' + wide + 'a*=a)'])
            assert.deepStrictEqual(uncovered(meterCode(source, DEPTH)).faults, [], source.slice(0, 30));
    });

    it('is tested by a walk that finds each kind of gap', function () {
        const faults = (name, flags, edit = (text) => text) => uncovered(edit(meterCode(position(name, 1000, 3), flags))).faults.join('\n');
        assert.match(faults('parameter default', DEPTH, (text) => text.replace(/__depth_enter\([\d.]+\)/g, '__depth_enter(1)')), /registers under weight 1/);
        assert.match(faults('right of *', ARMED, (text) => text.replace(/__depth_enter\([\d.]+\)/g, '__depth_enter(1)')), /registers under weight 1/);
        assert.match(faults('parameter default', ARMED), /parameters run outside the guard/);
        assert.match(uncovered(meterCode('class A{} class B extends A{}', ARMED)).faults.join(), /no constructor/);
        const open = 'const D = __depth_enter(1);var f=function(){return F(' + '0,'.repeat(100) + '1)};__depth_exit(D, 0)';
        assert.match(uncovered(open).faults.join(), /registers under weight 1/);
        const holds = (body) => uncovered('const D = __depth_enter(1);' + body + ';__depth_exit(D, 0)').faults.join();
        for (const body of ['var f=function(){return 1}', 'function f(){}', '(()=>()=>1)()', 'g(()=>1)', 'var o={m(){return 1}}', 'class A{x=1}', 'class A{static{g()}}'])
            assert.match(holds(body), /no weight: /, body);
        for (const body of ['(()=>1)()', '__setconcatL(1, () => 2, null, "a", "*")']) assert.strictEqual(holds(body), '', body);
        assert.match(uncovered('var a=1').faults.join(), /no weight: the top level/);
    });
});
