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
 * XChain VM: contract compile
 *
 * Compiles the contract wrapper of one execution, with or without the per-block cache of
 * compiled data (vm._blockCache).
 ********************************************************************/
// @ts-nocheck

const crypto = require('crypto');

/**
 * Compile fullSource in isolate.
 *
 * Under an engine rule it is compiled from source on every call. Reusing compiled data
 * leaves the isolate a few hundred bytes emptier, which a contract at the heap limit could
 * turn into another result on a node that ran it before, and the engine binding never frees
 * the copy it makes to produce that data.
 */
function compileContract(vm, isolate, contractIndex, fullSource, engineRuleOn) {
    if (engineRuleOn) return vm.isolateManager.compileScript(isolate, fullSource, null, false);
    // Per-block compilation cache. The key MUST cover every byte that varies
    // in the compiled source, not just the contract code. fullSource also bakes in
    // __methodName and the __isCrossCall/__readManifest flags (and the metered
    // body, which the eval-order gate can rewrite), so keying on the code
    // alone would collide two executes of the same contract at the same index that
    // differ only by method: e.g. "increment"/"decrement" (same length) yield
    // same-length fullSource, and V8 accepts one method's cachedData for the
    // other, running the wrong method's bytecode. Keying on sha256(fullSource)
    // makes every cache hit byte-exact.
    const fullHash = crypto.createHash('sha256').update(fullSource).digest('hex');
    const cacheKey = (contractIndex != null ? contractIndex : '0') + ':' + fullHash;
    let cachedData = null;
    if (vm._blockCache && vm._blockCache.has(cacheKey))
        cachedData = vm._blockCache.get(cacheKey);
    const script = vm.isolateManager.compileScript(isolate, fullSource, cachedData);
    if (vm._blockCache && !vm._blockCache.has(cacheKey) &&
        vm._blockCache.size < (vm.limits.maxBlockCacheSize || 1000)) {
        try {
            const newCachedData = vm.isolateManager.getCachedData(script);
            vm._blockCache.set(cacheKey, newCachedData);
        } catch (e) {
            // Cache extraction failure is non-fatal
        }
    }
    return script;
}

module.exports = { compileContract };
