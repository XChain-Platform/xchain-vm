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
 * Host side of the native depth rule
 *
 * The bridge parses host-call arguments and serializes results with the host's
 * own recursive natives, and hands the arguments on with apply. Under the
 * activation each step is preceded by a flat check, so a value that is too deep
 * (a stored value older than the rule can be) ends in the same depth fault on
 * every host instead of in a stack overflow at a host-dependent size.
 ********************************************************************/
'use strict';

const { MAX_STRUCTURE_DEPTH, MAX_HOST_ARGUMENTS, DEPTH_MARK } = require('./limits.js');

// The deepest nesting of a JSON text. Brackets inside string literals are data.
function textDepth(text) {
    let depth = 0, deepest = 0, inString = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text.charCodeAt(i);
        if (inString) {
            if (ch === 92) i++;
            else if (ch === 34) inString = false;
        } else if (ch === 34) inString = true;
        else if (ch === 91 || ch === 123) { if (++depth > deepest) deepest = depth; }
        else if (ch === 93 || ch === 125) depth--;
    }
    return deepest;
}

// True when a plain value nests past the limit. Walks one level at a time, so it
// never recurses and stops at the first level past the limit.
function valueTooDeep(root, limit) {
    let level = root !== null && typeof root === 'object' ? [root] : [];
    for (let depth = 1; level.length > 0; depth++) {
        if (depth > limit) return true;
        const next = [];
        for (const node of level)
            for (const child of Object.values(node))
                if (child !== null && typeof child === 'object') next.push(child);
        level = next;
    }
    return false;
}

// The arguments of one host call, or null when they fail a check. The argument list
// is itself one level.
function readArguments(jsonArgs) {
    if (typeof jsonArgs !== 'string' || textDepth(jsonArgs) > MAX_STRUCTURE_DEPTH + 1) return null;
    const args = JSON.parse(jsonArgs);
    return Array.isArray(args) && args.length <= MAX_HOST_ARGUMENTS ? args : null;
}

const resultTooDeep = (result) => valueTooDeep(result, MAX_STRUCTURE_DEPTH);

// A stored value past the limit cannot be read under the rule, and past a host-dependent
// depth it cannot be sent to the worker process either, so a run that carries one ends in
// the depth fault before it is handed over, in the worker and in-process alike.
const DEPTH_FAULT = 'out_of_stack: maximum call depth exceeded';
const stateTooDeep = (state) => Object.values(state || {}).some(resultTooDeep);

module.exports = { textDepth, valueTooDeep, readArguments, resultTooDeep, stateTooDeep, DEPTH_FAULT, DEPTH_MARK };
