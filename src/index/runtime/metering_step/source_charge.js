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
 * XChain VM: the charge for a contract source
 *
 * Under the allocation meter every run pays for the lint and the metering of its source, by
 * the size of the source (../../../metering/source_price.js). It is charged before either is
 * done and before any cache is read, so it never depends on what a host has kept, and a run
 * that cannot pay for the work ends without it.
 ********************************************************************/
// @ts-nocheck

const { sourceGas } = require('../../../metering/source_price.js');
const { isAllocationMeterActive } = require('../../height_gates/allocation_meter.js');
const { GasExhaustedError } = require('../../../errors.js');

// The gas a run of this source pays at a block, 0 where the rule is off. The count is kept
// by the hash of the source, only to save making it again.
function sourceCharge(vm, code, codeHash, { network, coin, height }) {
    if (!isAllocationMeterActive(network, coin, height)) return 0;
    let units = vm._sourceUnits.get(codeHash);
    if (units === undefined) {
        units = sourceGas(code);
        if (vm._sourceUnits.size >= vm.limits.maxMeteredCacheSize) vm._sourceUnits.clear();
        vm._sourceUnits.set(codeHash, units);
    }
    return units * vm.gasSchedule.VM_COMPUTATION;
}

// Charge it. Returns the result that ends the run when the gas does not cover it, or null.
function chargeSource(vm, gasTracker, emissionCollector, code, codeHash, block) {
    const gas = sourceCharge(vm, code, codeHash, block);
    if (gas === 0) return null;
    try { gasTracker.charge(gas); } catch (e) {
        if (!(e instanceof GasExhaustedError)) throw e;
        return vm.errorResult(gasTracker, emissionCollector,
            'out_of_gas: used ' + e.used + ' of ' + e.ceiling, gasTracker.ceiling);
    }
    return null;
}

module.exports = { sourceCharge, chargeSource };
