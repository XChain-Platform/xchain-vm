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
 * XChain VM: sized cache
 *
 * A Map bounded by the bytes its entries hold as well as by their number.
 ********************************************************************/
// @ts-nocheck

const { isStringOneByteRepresentation } = require('v8');

// Bytes the engine holds for a string: one or two a character. An engine that cannot say
// which counts as two.
function textBytes(text) {
    const oneByte = !!isStringOneByteRepresentation && isStringOneByteRepresentation(text);
    return oneByte ? text.length : text.length * 2;
}

class SizedCache extends Map {
    constructor(maxBytes) {
        super();
        this.maxBytes = maxBytes;
        this.bytes = 0;
        this.sizes = new Map();
    }

    // Whether an entry goes in with nothing dropped.
    fits(bytes, maxEntries) {
        return this.size < maxEntries && this.bytes + bytes <= this.maxBytes;
    }

    // Store an entry, dropping the oldest ones until it fits. One larger than the whole
    // cache is not stored and drops nothing.
    keep(key, value, bytes, maxEntries) {
        if (bytes > this.maxBytes) return;
        this.delete(key);
        while (this.size > 0 && !this.fits(bytes, maxEntries)) this.delete(this.keys().next().value);
        this.set(key, value);
        this.sizes.set(key, bytes);
        this.bytes += bytes;
    }

    delete(key) {
        this.bytes -= this.sizes.get(key) || 0;
        this.sizes.delete(key);
        return super.delete(key);
    }

    clear() {
        this.bytes = 0;
        this.sizes.clear();
        super.clear();
    }
}

// Store an entry in either kind of cache, dropping the oldest at capacity (a Map keeps
// insertion order). Only a SizedCache asks for the entry's size.
function keepNewest(cache, key, value, bytesOf, maxEntries) {
    if (cache instanceof SizedCache) { cache.keep(key, value, bytesOf(value), maxEntries); return; }
    if (cache.size >= maxEntries) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, value);
}

module.exports = { SizedCache, keepNewest, textBytes };
