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
 * XChain VM: runs whose wall clock is a host fault
 *
 * Under the allocation meter gas pays for the work a run does, so the clock can only be
 * reached on a host that has stopped working, and a result there would differ from node
 * to node. An execution with no block context is below every activation.
 ********************************************************************/
'use strict';

const { pkg3CoinFromAddress } = require('./activations.js');
const { isAllocationMeterActive } = require('../height_gates/allocation_meter.js');

function clockIsHostFault(opts) {
    const block = opts && opts.blockContext;
    return !!block && isAllocationMeterActive(opts.network, pkg3CoinFromAddress(opts.contractAddress), Number(block.height)) === true;
}

module.exports = { clockIsHostFault };
