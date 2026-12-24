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
 * XChain VM: source lint and metering
 *
 * The two source-keyed caches (metered code, execute-time lint verdict)
 * and the deploy-time syntax and float-warning wrappers. Both caches are
 * invisible to consensus: a hit returns exactly what a fresh call would.
 * XChainVM prototype methods, installed by the entry (../../index.js).
 ********************************************************************/
// @ts-nocheck

const crypto = require('crypto');

const { meterCode }     = require('../../metering.js');
const { assertMeteredSize, MeteredSizeError } = require('../../metering/size_limit.js');
const { keepNewest, textBytes } = require('../caches/sized_cache.js');
const { verdictBytes } = require('../caches/vm_caches.js');
const { validateSyntax, checkFloatWarnings } = require('../../syntax.js');

// What a remembered refusal counts for: its key.
const REFUSAL_BYTES = 256;

module.exports = {
    /**
     * Return the gas-metered form of `code`, from the metered-source cache when
     * possible. meterCode() is a pure AST transform (acorn parse + AST walk +
     * astring regen over up to maxCodeSize bytes), the single most expensive step
     * of a warm execute, and its output depends ONLY on `code` and the
     * consensus gate flags, all folded into the cache key. A hit therefore returns
     * byte-identical metered source to a fresh meterCode() call, so the cache is
     * invisible to consensus (same key -> same transform) and only removes
     * redundant per-execute parsing.
     *
     * The key hashes the source with sha256 so a 64KB body is compared in 32 bytes
     * and appends every gate bit. The cache persists
     * across blocks (unlike _blockCache, the V8 cachedData store cleared by
     * endBlock): a contract re-executing block after block re-meters at most once
     * per (source, gate-flags) pair. Bounded by maxMeteredCacheSize with FIFO
     * eviction, and under an engine rule by the bytes held too; correctness holds
     * when it is empty.
     *
     * A metering failure (invalid source) is propagated by throwing and is NOT
     * cached: the miss path stays simple and the cache holds only valid output.
     * @param {string} code
     * @param {boolean} specEvalOrder
     * @param {boolean} meterCallSpread
     * @param {boolean} meterRestPattern
     * @param {string} [codeHash] - precomputed sha256(code) hex. Optional: execute()
     *        computes the digest once and shares it with the lint-verdict cache
     *        so a 64KB body is hashed once per execution, not twice.
     *        Omitting it recomputes the identical digest, so the key is unchanged.
     * @param {boolean} [nativeStackTerminal] - native stack activation; a fourth key bit,
     *        so armed and unarmed executions never share a metered source
     * @param {boolean} [meterToNumber] - ToNumber size-meter activation
     * @param {boolean} [meterAllocations] - allocation-meter activation
     * @param {boolean} [nativeDepth] - native depth activation
     * @param {number} [maxChars] - throw MeteredSizeError for a longer metered source, whose text
     *        is never cached: under an engine rule the refusal is, by the limit it met
     * @param {boolean} [bounded] - an engine rule is on (caches/rule_scope.js)
     * @returns {string} metered source
     */
    getMeteredCode(code, specEvalOrder, meterCallSpread, meterRestPattern, codeHash,
        nativeStackTerminal) {
        const meterToNumber = arguments[6] === true;
        const meterAllocations = arguments[7] === true;
        const nativeDepth = arguments[8] === true;
        const maxChars = arguments[9];
        const bounded = arguments[10] === true;
        const cache = bounded ? this._boundedText : this._meteredCache;
        const key = (codeHash || crypto.createHash('sha256').update(code).digest('hex')) +
            ':' + (specEvalOrder ? '1' : '0') + (meterCallSpread ? '1' : '0') +
            (meterRestPattern ? '1' : '0') + (nativeStackTerminal ? '1' : '0') +
            (meterToNumber ? '1' : '0') + (meterAllocations ? '1' : '0') + (nativeDepth ? '1' : '0');
        const hit = cache.get(key);
        if (hit !== undefined) {
            assertMeteredSize(hit.length, maxChars);
            return hit;
        }
        const refusal = key + ':over' + maxChars;
        if (cache.has(refusal)) throw new MeteredSizeError();
        const meter = () => meterCode(code, {
            specEvalOrder: specEvalOrder,
            meterCallSpread: meterCallSpread,
            meterRestPattern: meterRestPattern,
            nativeStackTerminal: !!nativeStackTerminal,
            meterToNumber: !!meterToNumber,
            meterAllocations: !!meterAllocations,
            nativeDepth,
            maxChars
        });
        let metered;
        try {
            metered = meter();
            assertMeteredSize(metered.length, maxChars);
        } catch (e) {
            if (bounded && e instanceof MeteredSizeError) keepNewest(cache, refusal, '', () => REFUSAL_BYTES, this.limits.maxMeteredCacheSize);
            throw e;
        }
        // This cache never feeds consensus, so the eviction policy is a pure
        // memory/hit-rate tradeoff, not a determinism concern.
        keepNewest(cache, key, metered, textBytes, this.limits.maxMeteredCacheSize);
        return metered;
    },

    /**
     * Return the execute-time consensus source-lint verdict for `code` under the
     * resolved ban flags, from the verdict cache when possible.
     *
     * validateSyntax() is a pure function of the code plus every flag parameter of this
     * method, all folded into the key, so a hit returns the verdict a fresh call would
     * produce. The two Pkg 3 rules share ONE activation and are therefore threaded as
     * one bit; every other refinement rides its own gate and cache bit.
     *
     * This exists because validateSyntax spawns an ivm.Isolate for its V8 syntax check
     * and then acorn-parses the source; paying that on every execute of a hot contract
     * would put an isolate spawn on the execution path. The CALLER charges the lint gas
     * unconditionally, before consulting this cache, so cache state can never move
     * gasUsed. Bounded like the metered-source cache (a pure memory/hit-rate tradeoff,
     * not a determinism concern); correctness holds when it is empty.
     *
     * @param {string} code
     * @param {boolean} enforceBannedAsync
     * @param {boolean} enforceLintHardening
     * @param {boolean} enforcePkg3Bans - banned-generator + banned-wasm (one gate)
     * @param {boolean} enforceLintGlobalAlias - LINT_GLOBAL_ALIAS refinement (own gate)
     * @param {boolean} enforceBannedRest - banned-rest (REST_PATTERN_METER, own gate)
     * @param {boolean} enforceLintOptionalChain - LINT_OPTIONAL_CHAIN refinement
     * @param {string} [codeHash] - precomputed sha256(code) hex (see getMeteredCode)
     * @param {boolean} [enforceBannedWith] - banned-with (own per-coin height gate);
     *        omitted means off, like the optional-chain bit
     * @param {boolean} [enforceLintDestructure] - destructure refinement (own per-coin
     *        height gate); omitted means off
     * @param {boolean} [enforceLintSyntaxDepth] - syntax-depth bound, host-fault overflow
     *        and deploy-equal nesting (own per-coin height gate); omitted means off.
     *        The delimiter rule needs no bit: this path has always enforced it.
     * @param {boolean} [enforceLintRegexGroupDepth] - regex group-depth bound; omitted
     *        means off so historical execute-time verdicts stay unchanged.
     * @param {boolean} [enforceLintTokenizerComplete] - refuse a source the depth-scan
     *        tokenizer cannot read to its end (own block-time gate); omitted means off.
     * @param {boolean} [bounded] - an engine rule is on (caches/rule_scope.js); it picks
     *        the cache and never the verdict, so it has no key bit
     * @returns {{valid: boolean, error?: string}}
     */
    getLintVerdict(
        code,
        enforceBannedAsync,
        enforceLintHardening,
        enforcePkg3Bans,
        enforceLintGlobalAlias,
        enforceBannedRest,
        enforceLintOptionalChain,
        codeHash,
        enforceBannedWith,
        enforceLintDestructure,
        enforceLintSyntaxDepth,
        enforceLintRegexGroupDepth,
        enforceLintTokenizerComplete
    ) {
        const bannedWith = enforceBannedWith === true;
        const lintDestructure = enforceLintDestructure === true;
        const syntaxDepth = enforceLintSyntaxDepth === true;
        const regexGroupDepth = enforceLintRegexGroupDepth === true;
        const tokenizerComplete = enforceLintTokenizerComplete === true;
        const key = (codeHash || crypto.createHash('sha256').update(code).digest('hex')) +
            ':' + (enforceBannedAsync ? '1' : '0') +
            (enforceLintHardening ? '1' : '0') +
            (enforcePkg3Bans ? '1' : '0') +
            (enforceLintGlobalAlias ? '1' : '0') +
            (enforceBannedRest ? '1' : '0') +
            (enforceLintOptionalChain === true ? '1' : '0') +
            (bannedWith ? '1' : '0') +
            (lintDestructure ? '1' : '0') +
            (syntaxDepth ? '1' : '0') +
            (regexGroupDepth ? '1' : '0') +
            (tokenizerComplete ? '1' : '0');
        const cache = arguments[13] === true ? this._boundedVerdicts : this._lintVerdictCache;
        const hit = cache.get(key);
        if (hit !== undefined) return hit;
        const verdict = validateSyntax(code, {
            enforceBannedAsync:      enforceBannedAsync,
            enforceLintHardening:    enforceLintHardening,
            enforceBannedGenerator:  enforcePkg3Bans,
            enforceBannedWasm:       enforcePkg3Bans,
            enforceLintGlobalAlias:  enforceLintGlobalAlias,
            enforceBannedRest:       enforceBannedRest,
            enforceLintOptionalChain: enforceLintOptionalChain === true,
            enforceBannedWith:       bannedWith,
            enforceLintDestructure:  lintDestructure,
            enforceLintSyntaxDepth:  syntaxDepth,
            enforceLintRegexGroupDepth: regexGroupDepth,
            enforceLintTokenizerComplete: tokenizerComplete
        });
        keepNewest(cache, key, verdict, verdictBytes, this.limits.maxMeteredCacheSize);
        return verdict;
    },

    /**
     * Validate contract code syntax before deployment.
     * @param {string} code
     * @param {object} [opts]
     * @param {boolean} [opts.enforceBannedAsync=true] - block async/await/Promise
     *        (CONSENSUS_RULES 'banned-async'). CONSENSUS-GATED on the indexer:
     *        actions/deploy/lint.js passes the resolved VM_BANNED_ASYNC activation so a
     *        from-genesis replay reproduces the historical accept-below verdict.
     *        Defaults to true for author-facing callers (SDK linter, unit tests).
     * @returns {{ valid: boolean, error?: string }}
     */
    validateSyntax(code, opts) {
        return validateSyntax(code, opts);
    },

    /**
     * Check for floating-point usage warnings.
     * @param {string} code
     * @returns {string[]}
     */
    checkFloatWarnings(code) {
        return checkFloatWarnings(code);
    },
};
