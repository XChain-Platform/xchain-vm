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
 ********************************************************************/
'use strict';

const assert = require('assert');
const { describe } = require('../../helpers/deep_stack/suite.js')(__filename);
const childProcess = require('child_process');
const fs = require('fs');
const path = require('path');
const sandbox = require('../../../src/sandbox.js');
const XChainVM = require('../../../src/index.js');
const identityPin = require('../../../bin/pins/identity.json');
const { readPinnedSdkFile } = require('../../helpers/pinned_sdk_file.js');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

const GAS_SCHEDULE = {
    VM_COMPUTATION: 1, VM_STATE_READ: 100, VM_STATE_WRITE: 200, VM_STATE_DELETE: 100,
    VM_ORACLE_READ: 100, VM_CROSSCHAIN_READ: 100, VM_ATTEST_REQUEST: 5000, VM_EMISSION: 500,
    VM_XCALL_REQUEST: 2000, VM_XCALL_CALLBACK: 20000
};

function newVm() {
    return new XChainVM({
        gasSchedule: GAS_SCHEDULE,
        gasCeiling: 1000000,
        execution: 'in-process'
    });
}

const CONTEXT = { height: 10000000, timestamp: 1786060800, hash: 'b'.repeat(64) };
const PRE_PKG3_CONTEXT = { height: 960999, timestamp: 1700000000, hash: 'c'.repeat(64) };
// Height 1 is below every testnet BigInt strip arm; testnet runs Package 3 from genesis, so the
// surface is still stripped there by Package 3 compatibility while the map decision is off.
const PRE_ARM_TESTNET_CONTEXT = { height: 1, timestamp: 1786060800, hash: 'd'.repeat(64) };
const ADDRESS = 'C:BTC:1';

async function withStripOptions(run) {
    const original = sandbox.stripGlobals;
    const observed = [];
    sandbox.stripGlobals = function captureStripOptions(isolate, context, stripOptions) {
        observed.push({ ...stripOptions });
        return original(isolate, context, stripOptions);
    };
    try {
        return { result: await run(), observed };
    } finally {
        sandbox.stripGlobals = original;
    }
}

function executeWithStripOptions(opts) {
    return withStripOptions(() => newVm().execute(opts));
}

async function assertParallelIsolation() {
    const code = "module.exports = function(){ return typeof BigInt64Array; };";
    const base = {
        code, state: {}, method: 'default', params: [], caller: 'bc1qcaller',
        contractAddress: ADDRESS, contractIndex: 1, txHash: 'a'.repeat(64)
    };
    const { result: [armed, unarmed], observed } = await withStripOptions(() => Promise.all([
        newVm().execute({
            ...base, network: 'regtest',
            blockContext: { height: 0, timestamp: 0, hash: 'b'.repeat(64) }
        }),
        newVm().execute({ ...base, network: 'testnet', blockContext: PRE_ARM_TESTNET_CONTEXT })
    ]));

    assert.strictEqual(armed.success, true, armed.error);
    assert.strictEqual(unarmed.success, true, unarmed.error);
    // Package 3 strips the surface on both venues; each execution keeps its own map decision.
    assert.strictEqual(armed.returnValue, '"undefined"');
    assert.strictEqual(unarmed.returnValue, '"undefined"');
    assert.deepStrictEqual(observed.map((o) => o.stripBigIntSurface).sort(), [false, true]);
}

async function assertMainnetArmedDecision() {
    const { result, observed } = await executeWithStripOptions({
        code: "module.exports = function(){ return typeof BigInt64Array; };",
        state: {}, method: 'default', params: [], caller: 'bc1qcaller',
        contractAddress: ADDRESS, contractIndex: 1, txHash: 'a'.repeat(64),
        blockContext: CONTEXT, network: 'mainnet'
    });

    assert.strictEqual(result.success, true, result.error);
    assert.strictEqual(result.returnValue, '"undefined"');
    assert.strictEqual(observed.length, 1);
    assert.strictEqual(observed[0].stripBigIntSurface, true);
}

function assertPinnedSdkVendorParity() {
    const entry = identityPin.files['src/stripped-globals.js'];
    assert.match(entry.sdkCommit, /^[0-9a-f]{40}$/);
    const commonGitDir = childProcess.execFileSync(
        'git', ['rev-parse', '--path-format=absolute', '--git-common-dir'],
        { cwd: REPO_ROOT, encoding: 'utf8' }
    ).trim();
    const sdkRoot = path.resolve(commonGitDir, '..', '..', 'xchain-sdk');
    const sdkPath = entry.sdkPath.replace(/^xchain-sdk\//, '');
    const vendored = readPinnedSdkFile(sdkRoot, entry.sdkCommit, sdkPath);

    assert.deepStrictEqual(vendored, fs.readFileSync(path.join(REPO_ROOT, 'src/stripped-globals.js')));
}

describe('BigInt surface strip execute threading', function () {
    it('matches the pinned companion SDK commit byte for byte', assertPinnedSdkVendorParity);

    it('passes the unarmed map decision beside Package 3 compatibility', async function () {
        const { result, observed } = await executeWithStripOptions({
            code: "module.exports = function(){ return [typeof BigInt64Array, typeof BigUint64Array, typeof DataView.prototype.getBigInt64, typeof globalThis['Web' + 'Assembly']]; };",
            state: {}, method: 'default', params: [], caller: 'bc1qcaller',
            contractAddress: ADDRESS, contractIndex: 1, txHash: 'a'.repeat(64),
            blockContext: PRE_ARM_TESTNET_CONTEXT, network: 'testnet'
        });

        assert.strictEqual(result.success, true, result.error);
        assert.strictEqual(result.returnValue, '["undefined","undefined","undefined","undefined"]');
        assert.strictEqual(observed.length, 1);
        assert.strictEqual(observed[0].stripWasm, true);
        assert.strictEqual(observed[0].stripBigIntSurface, false);
    });

    it('passes the armed map decision on mainnet from genesis', assertMainnetArmedDecision);

    it('strips the surface on regtest from genesis', async function () {
        const { result, observed } = await executeWithStripOptions({
            code: "module.exports = function(){ return [typeof BigInt64Array, typeof BigUint64Array, typeof DataView.prototype.getBigInt64, typeof globalThis['Web' + 'Assembly']]; };",
            state: {}, method: 'default', params: [], caller: 'bc1qcaller',
            contractAddress: ADDRESS, contractIndex: 1, txHash: 'a'.repeat(64),
            blockContext: { height: 0, timestamp: 0, hash: 'b'.repeat(64) }, network: 'regtest'
        });

        assert.strictEqual(result.success, true, result.error);
        assert.strictEqual(result.returnValue, '["undefined","undefined","undefined","undefined"]');
        assert.strictEqual(observed.length, 1);
        assert.strictEqual(observed[0].stripBigIntSurface, true);
    });

    it('isolates armed and unarmed decisions across parallel executions', assertParallelIsolation);

    it('uses the deploy context for manifest execution', async function () {
        const code = "module.exports = { permissions: typeof BigInt64Array === 'undefined' ? ['SEND'] : [] };";
        const mainnet = await withStripOptions(() => newVm().readManifest(code, {
            network: 'mainnet', contractAddress: ADDRESS, blockContext: PRE_PKG3_CONTEXT
        }));
        const testnet = await withStripOptions(() => newVm().readManifest(code, {
            network: 'testnet', contractAddress: ADDRESS, blockContext: PRE_ARM_TESTNET_CONTEXT
        }));

        assert.strictEqual(mainnet.result.success, true, mainnet.result.error);
        assert.strictEqual(testnet.result.success, true, testnet.result.error);
        // Mainnet strips from genesis even below 961000; testnet below its arm leaves the map
        // decision off and is stripped by Package 3 compatibility alone.
        assert.deepStrictEqual(mainnet.result.manifest.permissions, ['SEND']);
        assert.deepStrictEqual(testnet.result.manifest.permissions, ['SEND']);
        assert.deepStrictEqual(mainnet.observed.map((o) => o.stripBigIntSurface), [true]);
        assert.deepStrictEqual(testnet.observed.map((o) => o.stripBigIntSurface), [false]);
    });
});
