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
 * XChain VM: engine rule scope
 *
 * Whether an execution runs under any of the allocation meter, the native depth rule and
 * the metered size limit. Caching follows it: with none of them on, compiled data is
 * reused within a block and the source caches are bounded by entries alone.
 ********************************************************************/
// @ts-nocheck

const { isAllocationMeterActive } = require('../height_gates/allocation_meter.js');
const { isNativeDepthActive } = require('../height_gates/native_depth.js');
const { isMeteredSizeLimitActive } = require('../height_gates/metered_size_limit.js');

const RULES = [isAllocationMeterActive, isNativeDepthActive, isMeteredSizeLimitActive];

const anyEngineRuleOn = (network, coin, height) => RULES.some((isActive) => isActive(network, coin, height));

module.exports = { anyEngineRuleOn };
