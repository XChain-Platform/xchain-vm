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
 * XChain VM: Benchmark Contract Path Regression
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const path = require('path');
const { loadContract } = require('../../bench/harness.js');
const { E2EHarness } = require('../e2e/helpers/harness.js');

describe('Benchmark contract path confinement', function() {
    it('loads contracts within bench/contracts', function() {
        assert.match(loadContract('trivial.js'), /module\.exports/);
        assert.match(loadContract('stress/gas_burner.js'), /module\.exports/);
    });

    it('refuses names that resolve outside bench/contracts', function() {
        const outside = path.resolve(__dirname, '../../bench/harness.js');
        for (const name of ['../harness.js', 'stress/../../harness.js', outside]) {
            assert.throws(
                () => loadContract(name),
                /loadContract: name resolves outside bench\/contracts\//
            );
        }
    });
});

describe('E2E contract path confinement', function() {
    it('loads contracts within test/e2e/fixtures/contracts', function() {
        assert.match(E2EHarness.prototype.loadContract('counter.js'), /module\.exports/);
    });

    it('refuses names that resolve outside test/e2e/fixtures/contracts', function() {
        const outside = path.resolve(__dirname, '../e2e/helpers/harness.js');
        for (const name of ['../../helpers/harness.js', outside]) {
            assert.throws(
                () => E2EHarness.prototype.loadContract(name),
                /loadContract: name resolves outside test\/e2e\/fixtures\/contracts\//
            );
        }
    });
});
