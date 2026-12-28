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
 * Native depth limits
 *
 * MAX_STRUCTURE_DEPTH bounds the nesting of one value or JSON text handed to a
 * native that recurses. It stays at MAX_STACK_DEPTH_MUSL, the bound the value
 * guard already used, so no value that was accepted at its edge is refused.
 *
 * MAX_NATIVE_LEVELS bounds everything on the stack at once. Each running thing costs
 * one level: a contract frame unit (metering/frame_weight.js), a builtin wrapper, a
 * harness step, a link of an instanceof walk, a level of a value walk. The budget holds
 * a value at the structure limit under as many contract frames as the frame rule allows,
 * and 16 more. It is far below the stack a contract is given (deep_stack/limits.js), so
 * no weight has to match what the engine takes: the test named stack_margin ends the
 * dearest known programs on this budget with every limit here multiplied by 20.
 *
 * A wrapper pushes its arguments again, so it holds one level more for each
 * ARGUMENTS_PER_LEVEL of them. A contract frame's own list is in its weight or its
 * spread hold.
 *
 * MAX_BOUND_LINKS bounds bind of a bound function: instanceof walks that chain
 * recursively, and walks that start walks share the budget like everything else.
 *
 * MAX_HOST_ARGUMENTS is the longest argument list the frame budget lets a
 * contract push (64 per unit, 256 units); the host refuses a longer one.
 *
 * FREE_LEVELS is what may be held before a builtin with no price of its own costs a gas: four
 * builtins inside each other, so an iterator helper over a helper stays below it.
 ********************************************************************/
'use strict';

const { MAX_STACK_DEPTH_MUSL } = require('../../constants.js');

const MAX_STRUCTURE_DEPTH = MAX_STACK_DEPTH_MUSL;
const MAX_NATIVE_LEVELS = 2 * MAX_STACK_DEPTH_MUSL + 16;
const ARGUMENTS_PER_LEVEL = 64;
const MAX_BOUND_LINKS = 64;
const MAX_HOST_ARGUMENTS = 64 * MAX_STACK_DEPTH_MUSL;
const FREE_LEVELS = 4;

// The bridge returns this instead of a JSON frame ('\x01...') when a depth check
// fails on the host; the harness turns it into the depth fault.
const DEPTH_MARK = '\x04';

module.exports = {
    MAX_STRUCTURE_DEPTH, MAX_NATIVE_LEVELS, ARGUMENTS_PER_LEVEL, MAX_BOUND_LINKS, MAX_HOST_ARGUMENTS, FREE_LEVELS, DEPTH_MARK,
};
