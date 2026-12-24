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
 * Multiplies every depth limit by RAISED_LIMITS. For NODE_OPTIONS=--require, so that it
 * runs before the VM loads, in the worker contracts run in as well.
 ********************************************************************/
'use strict';

const TIMES = Number(process.env.RAISED_LIMITS);
const constants = require('../../../../src/index/constants.js');
const limits = require('../../../../src/index/armed_harness/native_depth/limits.js');

for (const name of ['MAX_STACK_DEPTH', 'MAX_STACK_DEPTH_MUSL']) constants[name] *= TIMES;
for (const name of ['MAX_STRUCTURE_DEPTH', 'MAX_NATIVE_LEVELS', 'MAX_BOUND_LINKS', 'MAX_HOST_ARGUMENTS']) limits[name] *= TIMES;
