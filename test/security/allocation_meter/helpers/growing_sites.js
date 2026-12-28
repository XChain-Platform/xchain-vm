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
 * The source rule for harness copies: which growing allocations the armed harness has
 *
 * Reads the harness with every rule armed and lists, inside functions, each literal that
 * starts empty, each spread or rest, each key listing, and each store by a computed key.
 * Those are the ways harness code makes something as large as contract data. A store is
 * covered when what it writes to came from a charged maker of charged_copies.js, when it
 * replaces an argument, or when its key is a number the source states.
 ********************************************************************/
// @ts-nocheck
'use strict';

const acorn = require('acorn');
const walk = require('acorn-walk');

const MAKERS = ['__amCopy', '__amNullArray', '__amScratch', '__amPut', '__amPop'];
const LISTINGS = /^(__ownNames|__ownSyms|__okeys|__rsfOkeys)$/;
const isFunction = (n) => /Function/.test(n.type);
const isFixedStore = (left) => left.object.name === 'arguments' || typeof left.property.value === 'number';

function functionName(ancestors, text) {
    for (let i = ancestors.length - 1; i > 0; i--) {
        const f = ancestors[i], p = ancestors[i - 1];
        if (!isFunction(f)) continue;
        if (f.id) return f.id.name;
        if (p.type === 'VariableDeclarator') return p.id.name;
        if (p.type === 'Property') return String(p.key.name || p.key.value) + '()';
        if (p.type === 'AssignmentExpression') return text(p.left) + '=';
        if (p.type === 'CallExpression') return text(p).split('function')[0].trim();
    }
    return 'top';
}

const isEmptyLiteral = (n) => (n.type === 'ArrayExpression' && n.elements.length === 0) ||
    (n.type === 'ObjectExpression' && n.properties.every((p) => p.type === 'Property' && !p.computed && p.key.name === '__proto__'));

// Every growing allocation inside a function of the source, as "function | text".
function growingSites(source) {
    const ast = acorn.parse(source, { ecmaVersion: 2025 });
    const text = (n) => source.slice(n.start, n.end).replace(/\s+/g, ' ');
    const sites = [], made = new Set();
    walk.full(ast, (n) => {
        const to = n.type === 'VariableDeclarator' ? n.id : (n.type === 'AssignmentExpression' ? n.left : null);
        const from = n.type === 'VariableDeclarator' ? n.init : n.right;
        if (to && from && from.type === 'CallExpression' && MAKERS.includes(from.callee.name)) made.add(text(to));
    });
    walk.fullAncestor(ast, (n, _, ancestors) => {
        // One function deep is the harness body, which runs before any contract code.
        if (ancestors.filter(isFunction).length < 2) return;
        const add = (what) => sites.push(functionName(ancestors, text) + ' | ' + what);
        if (isEmptyLiteral(n)) add(text(n));
        if (n.type === 'SpreadElement' || n.type === 'RestElement') add(text(n));
        if (n.type === 'CallExpression' && LISTINGS.test(n.callee.name || '')) add(text(n));
        if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && n.left.computed && !isFixedStore(n.left) &&
            !made.has(text(n.left.object))) add(text(n.left) + ' =');
    });
    return [...new Set(sites)];
}

module.exports = { growingSites };
