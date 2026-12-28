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
 * Gives a run under the allocation meter a wall clock of XVM_TEST_WALL_MS, or 300 ms, in
 * place of the host fault limit. For NODE_OPTIONS=--require, so that it runs before the VM loads in the worker.
 ********************************************************************/
'use strict';

require('../../../src/consensus-wall-clock.js').HOST_FAULT_WALL_MS = Number(process.env.XVM_TEST_WALL_MS || 300);
