/*********************************************************************
 *
 * Copyright © 2025-2026 Dankest, LLC
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 *********************************************************************/

'use strict';

const assert = require('assert');
const fs     = require('fs');
const os     = require('os');
const path   = require('path');

function assertNoRootSelfLink(repoRoot) {
    const entry = path.join(repoRoot, 'xchain-vm');
    let stat;

    try {
        stat = fs.lstatSync(entry);
    } catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
    }

    if (stat.isSymbolicLink() && fs.realpathSync(entry) === fs.realpathSync(repoRoot)) {
        assert.fail('xchain-vm repository root contains an xchain-vm symlink resolving to itself');
    }
}

describe('xchain-vm repository root self-link guard', function () {
    let fixture;
    let repoRoot;

    beforeEach(function () {
        fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'no-root-self-link-'));
        repoRoot = path.join(fixture, 'xchain-vm');
        fs.mkdirSync(repoRoot);
    });

    afterEach(function () {
        fs.rmSync(fixture, { recursive: true, force: true });
    });

    it('accepts a clean repository layout', function () {
        assert.doesNotThrow(() => assertNoRootSelfLink(repoRoot));
    });

    it('rejects an xchain-vm symlink that resolves to the repository root', function () {
        const selfLink = path.join(repoRoot, 'xchain-vm');
        fs.symlinkSync(repoRoot, selfLink, 'dir');

        assert.strictEqual(fs.realpathSync(selfLink), fs.realpathSync(repoRoot));
        assert.throws(() => assertNoRootSelfLink(repoRoot), /symlink resolving to itself/);
    });
});
