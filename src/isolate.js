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
 * XChain VM: Isolate Manager
 *
 * Manages V8 isolate creation, compilation, and disposal via
 * isolated-vm. All operations use synchronous APIs to prevent
 * async interleaving during contract execution.
 ********************************************************************/
// @ts-nocheck

const ivm = require('isolated-vm');

class IsolateManager {
    constructor(limits) {
        this.limits = limits;
    }

    /**
     * Create a new V8 isolate and context.
     * @param {number} [memoryLimit] - heap limit in MB, the configured maxMemory by default
     * @returns {{ isolate: ivm.Isolate, context: ivm.Context }}
     */
    createIsolate(memoryLimit = this.limits.maxMemory) {
        const isolate = new ivm.Isolate({
            memoryLimit  // MB
        });
        const context = isolate.createContextSync();
        return { isolate, context };
    }

    /**
     * Create a throwaway isolate for syntax validation (smaller memory limit).
     * @returns {{ isolate: ivm.Isolate }}
     */
    createThrowawayIsolate() {
        return new ivm.Isolate({ memoryLimit: 8 });
    }

    /**
     * Compile source code in an isolate.
     *
     * Cache handling is API-version-specific. Under isolated-vm 6.x cached
     * compilation data is an ExternalCopy<ArrayBuffer> handle carried on the
     * ScriptInfo, NOT a Script method: you CONSUME it by passing `cachedData`,
     * and you PRODUCE it by passing `produceCachedData: true` (V8 then attaches
     * the handle as `script.cachedData`). Passing a known-good handle skips the
     * parse; absent one we produce a handle so the caller can store it. V8
     * validates the handle against the source and transparently recompiles from
     * source on any mismatch (surfaced as `script.cachedDataRejected`), so the
     * cache is a pure parse-time speedup that can never change the compiled
     * program, its gas metering, or its execution result.
     * @param {ivm.Isolate} isolate
     * @param {ivm.ExternalCopy} [cachedData] - V8 cached compilation data handle
     * @param {boolean} [produce=true] - false when nothing will store the handle: producing
     *        one leaves a native copy of the source behind that no release gives back
     * @returns {ivm.Script}
     */
    compileScript(isolate, code, cachedData, produce = true) {
        const opts = cachedData ? { cachedData } : { produceCachedData: produce };
        return isolate.compileScriptSync(code, opts);
    }

    /**
     * Read the cached compilation data produced by a compileScript() call made
     * without a `cachedData` argument. Under isolated-vm 6.x the produced handle
     * is attached as `script.cachedData` (an ExternalCopy<ArrayBuffer>); this API
     * line carries no `Script.createCachedData()` method, and calling one throws
     * rather than returning a handle, which leaves the caches empty, so the
     * harness and every contract called again in a block are parsed anew.
     * @param {ivm.Script} script
     * @returns {ivm.ExternalCopy|null}
     */
    getCachedData(script) {
        return (script && script.cachedData) || null;
    }

    /**
     * Safely dispose an isolate.
     * @param {ivm.Isolate} isolate
     */
    dispose(isolate) {
        try {
            if (isolate && !isolate.isDisposed)
                isolate.dispose();
        } catch (e) {
            // Already disposed or other cleanup error; ignore
        }
    }
}

module.exports = IsolateManager;
