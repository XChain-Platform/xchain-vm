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
 * Wrapper holds of the native depth rule
 *
 * A builtin can reach another builtin with no contract function in between: a
 * bound method as toString, a nested array's join, an iterator over an iterator.
 * No contract frame is charged for such a level, so every wrapper a contract can
 * call holds a level of the shared budget while its body runs, and more for a long
 * argument list, because it pushes it again (limits.js). A step the metered code calls
 * for an operator, a spread or a template converts and reads values the same way, below
 * the contract's own frame, and holds one too.
 *
 * The bodies are found in the parsed harness, not by name, so a wrapper added
 * later is held too. A wrapper is a function that reads its receiver, its
 * arguments object or new.target, or is handed straight to an install call. A
 * function another function returns is the inner half of one and is left alone,
 * as its caller already holds the levels; the host call bridge is the exception, as it
 * serializes its arguments, which runs their toJSON and getters.
 * Builtins no rule wrapped are held by __pHoldBuiltins (harness_helpers.js).
 * The text stays on its lines.
 ********************************************************************/
// @ts-nocheck
'use strict';

const acorn = require('acorn');

const INSTALLERS = /^__(?:lockMethod|amLock|tnCopyCallShape)$/;
const HOST_BRIDGE = /^return function\(\) \{\s+var argList/;
const ARROW_WRAPPER = /^wrapped = \(\.\.\.args\) => \{/;
const WRAPPER_READS = new Set(['ThisExpression', 'MetaProperty']);

// Functions the harness installs by name.
const NAMED_WRAPPER = /^__rsfStringifyReentrant$/;
const STEP_INSTALLER = /^__lockGlobal$/;
const SPREAD_STEP = /^__nstArrspread$/;

// The gas hook runs at every metered step and calls nothing back.
const UNHELD = /^__gasFunc =/;

const isSpread = (fn) => fn.type === 'FunctionDeclaration' && SPREAD_STEP.test(fn.id.name);

function isStep(fn, parent) {
    if (isSpread(fn)) return true;
    return fn.type === 'FunctionExpression' && parent.type === 'CallExpression' && STEP_INSTALLER.test(parent.callee.name || '') && parent.arguments.includes(fn);
}

function isRead(node) {
    return WRAPPER_READS.has(node.type) || (node.type === 'Identifier' && node.name === 'arguments');
}

function childrenOf(node) {
    return Object.keys(node).flatMap((key) => node[key]).filter((child) => child && typeof child.type === 'string');
}

// Whether the function's own code, nested arrows included, reads its call.
function readsItsCall(fn) {
    const queue = childrenOf(fn);
    while (queue.length > 0) {
        const node = queue.pop();
        if (isRead(node)) return true;
        if (node.type !== 'FunctionExpression' && node.type !== 'FunctionDeclaration') queue.push(...childrenOf(node));
    }
    return false;
}

function isWrapper(fn, parent, text) {
    if (fn.type === 'FunctionDeclaration' && NAMED_WRAPPER.test(fn.id.name) || isStep(fn, parent)) return true;
    const arrow = fn.type === 'ArrowFunctionExpression';
    if (fn.type !== 'FunctionExpression' && !arrow) return false;
    const around = text.slice(parent.start, parent.start + 40);
    if (parent.type === 'ReturnStatement') return HOST_BRIDGE.test(around);
    if (parent.type === 'CallExpression') return INSTALLERS.test(parent.callee.name || '') && parent.arguments.includes(fn);
    return arrow ? ARROW_WRAPPER.test(around) : readsItsCall(fn) && !UNHELD.test(around);
}

function wrappersOf(text) {
    const found = [];
    const queue = [[acorn.parse(text, { ecmaVersion: 'latest' }), null]];
    while (queue.length > 0) {
        const [node, parent] = queue.pop();
        if (parent !== null && isWrapper(node, parent, text)) {
            found.push(node);
        }
        for (const child of childrenOf(node)) queue.push([child, node]);
    }
    return found;
}

// Directives keep their place at the head of the body.
function bodyStart(fn) {
    const directives = fn.body.body.filter((statement) => statement.directive !== undefined);
    return directives.length === 0 ? fn.body.start + 1 : directives[directives.length - 1].end;
}

// How many arguments a wrapper was called with. An arrow has no arguments object: it takes
// a rest list, or the one value it passes on.
function countOf(fn) {
    if (fn.type !== 'ArrowFunctionExpression') return 'arguments.length';
    return fn.params[0].type === 'RestElement' ? fn.params[0].argument.name + '.length' : '1';
}

function holdWrappers(text) {
    const inserts = [];
    for (const fn of wrappersOf(text)) {
        inserts.push([bodyStart(fn), ` var __pTook = 1 + __pSlots(${countOf(fn)}); __pEnter(__pTook); try {`], [fn.body.end - 1, '} finally { __pHeld -= __pTook; } ']);
    }
    inserts.sort((a, b) => a[0] - b[0]);
    let out = '', at = 0;
    for (const [index, insert] of inserts) { out += text.slice(at, index) + insert; at = index; }
    return out + text.slice(at);
}

module.exports = { holdWrappers, wrappersOf };
