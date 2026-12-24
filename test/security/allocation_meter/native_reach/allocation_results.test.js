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
 * Runs the cases of helpers/allocation_results_cases.js in five fresh processes.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { runCase } = require('./helpers/checks.js');

describe('allocation results reached with a contract value', function () {
    this.timeout(120000);
    for (const c of require('./helpers/allocation_results_cases.js')) it(c.title, () => runCase(c));
});
