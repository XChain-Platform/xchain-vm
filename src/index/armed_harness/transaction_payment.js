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

const EDITS = [[
    '        getCrossHops:        wrap(globalThis.__getCrossHops),',
    '        getCrossHops:        wrap(globalThis.__getCrossHops), getTransactionPayment: wrap(globalThis.__getTransactionPayment),',
]];

const HELPERS = '';
const LABEL = 'transaction payment';

module.exports = { LABEL, EDITS, HELPERS };
