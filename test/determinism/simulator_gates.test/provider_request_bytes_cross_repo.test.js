'use strict';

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
 * Pins the simulator's per-provider ATTEST request byte limits: the golden
 * values run everywhere, and the sibling read proves the indexer's provider
 * registry still agrees, so the simulator rejects what the chain rejects.
 ********************************************************************/

const assert = require('assert');
const path = require('path');

const { siblingCheckout, skipOrFail } = require('../../helpers/sibling_checkout.js');
const {
    ContractSimulator, DEFAULT_PROVIDER_REQUEST_BYTES,
} = require('../../../src/toolkit/simulator.js');

const GOLDEN_PROVIDER_REQUEST_BYTES = { http_get: 2048, llm: 8192 };
const REGISTRY_FILE = path.resolve(__dirname, '..', '..', '..', '..',
    'xchain-indexer', 'src', 'attestation', 'provider_registry.js');

// Fresh read: a module cached by an earlier suite would hide an on-disk edit.
function loadFresh(absPath) {
    const resolved = require.resolve(absPath);
    delete require.cache[resolved];
    return require(resolved);
}

describe('toolkit simulator defaults agree with the chain that charges them', function () {
    it('pins provider request byte defaults and applies them to new simulators', async function () {
        assert.deepStrictEqual(
            Object.assign({}, DEFAULT_PROVIDER_REQUEST_BYTES), GOLDEN_PROVIDER_REQUEST_BYTES);
        const sim = new ContractSimulator();
        try {
            assert.deepStrictEqual(
                Object.assign({}, sim.providerRequestBytes), GOLDEN_PROVIDER_REQUEST_BYTES);
        } finally { await sim.close(); }
    });

    it('sibling provider registry carries the same request byte limits', function () {
        const verdict = siblingCheckout(__dirname, REGISTRY_FILE);
        if (!skipOrFail(this, verdict, 'provider request byte parity (' + REGISTRY_FILE + ')')) return;
        const ProviderRegistry = loadFresh(REGISTRY_FILE);
        assert.deepStrictEqual(
            new ProviderRegistry().getRequestByteLimits(),
            Object.assign({}, DEFAULT_PROVIDER_REQUEST_BYTES));
    });
});
