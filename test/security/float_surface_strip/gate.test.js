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
 * Float surface strip activation and sandbox coverage.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const { Isolate } = require('isolated-vm');
const sandbox = require('../../../src/sandbox.js');
const { createVM, execute, XChainVM } = require('../../fuzz/helpers/harness.js');
const {
    FLOAT_SURFACE_STRIP_ACTIVATION,
    isFloatSurfaceStripActive,
} = require('../../../src/index/float_surface_strip/gate.js');

const CONTEXT = { height: 100, timestamp: 0, hash: 'abc123' };
const TESTNET_ARMED = 1796522400;
const EXPLOIT = `module.exports = function(xchain) {
    var f = new Float32Array(1);
    var u8 = new Uint8Array(f.buffer);
    f[0] = Infinity;
    f[0] = f[0] - f[0];
    xchain.state.set('arch', u8[3]);
    return u8[3];
};`;
const FLOAT64_EXPLOIT = EXPLOIT.replace(/Float32/g, 'Float64').replace(/u8\[3\]/g, 'u8[7]');
const DATAVIEW_EXPLOIT = `module.exports = function(xchain) {
    var b = new ArrayBuffer(4);
    var d = new DataView(b);
    d.setFloat32(0, Infinity - Infinity, true);
    var value = new Uint8Array(b)[3];
    xchain.state.set('arch', value);
    return value;
};`;

function evaluateAfterStrip(expression, opts) {
    const isolate = new Isolate({ memoryLimit: 8 });
    const context = isolate.createContextSync();
    try {
        sandbox.stripGlobals(isolate, context, opts);
        return isolate.compileScriptSync(expression).runSync(context);
    } finally {
        context.release();
        isolate.dispose();
    }
}

describe('float surface strip: sandbox', function () {
    this.timeout(30000);

    it('keeps float views reachable while the gate is off', function () {
        const result = evaluateAfterStrip(`JSON.stringify([
            typeof Float32Array,
            typeof Float64Array,
            typeof DataView.prototype.getFloat32,
            typeof DataView.prototype.getFloat64,
            typeof DataView.prototype.setFloat32,
            typeof DataView.prototype.setFloat64
        ])`, { stripFloatSurface: false });
        assert.strictEqual(result,
            '["function","function","function","function","function","function"]');
    });

    it('removes every float view while the gate is on', function () {
        const result = evaluateAfterStrip(`JSON.stringify([
            typeof Float16Array,
            typeof Float32Array,
            typeof Float64Array,
            typeof DataView.prototype.getFloat16,
            typeof DataView.prototype.getFloat32,
            typeof DataView.prototype.getFloat64,
            typeof DataView.prototype.setFloat16,
            typeof DataView.prototype.setFloat32,
            typeof DataView.prototype.setFloat64
        ])`, { stripFloatSurface: true });
        assert.strictEqual(result,
            '["undefined","undefined","undefined","undefined","undefined",' +
            '"undefined","undefined","undefined","undefined"]');
    });
});

describe('float surface strip: activation', function () {
    it('is active from genesis on mainnet and regtest and at the testnet instant', function () {
        assert.deepStrictEqual(FLOAT_SURFACE_STRIP_ACTIVATION, {
            mainnet: 0, testnet: TESTNET_ARMED, regtest: 0,
        });
        assert.strictEqual(Object.isSealed(FLOAT_SURFACE_STRIP_ACTIVATION), true);
        assert.strictEqual(isFloatSurfaceStripActive('regtest', 0), true);
        assert.strictEqual(isFloatSurfaceStripActive('mainnet', 0), true);
        assert.strictEqual(isFloatSurfaceStripActive('testnet', TESTNET_ARMED - 1), false);
        assert.strictEqual(isFloatSurfaceStripActive('testnet', TESTNET_ARMED), true);
        for (const network of ['unknown', undefined])
            assert.strictEqual(isFloatSurfaceStripActive(network, Number.MAX_SAFE_INTEGER), false);
    });

    it('is exported by the VM entry point', function () {
        assert.strictEqual(XChainVM.FLOAT_SURFACE_STRIP_ACTIVATION,
            FLOAT_SURFACE_STRIP_ACTIVATION);
        assert.strictEqual(XChainVM.isFloatSurfaceStripActive, isFloatSurfaceStripActive);
    });
});

(XChainVM ? describe : describe.skip)('float surface strip: execution', function () {
    this.timeout(30000);

    it('preserves the pre-activation result before the testnet instant', async function () {
        const result = await execute(createVM(), EXPLOIT, {
            network: 'testnet', blockContext: CONTEXT,
        });
        assert.strictEqual(result.success, true, result.error);
        assert.strictEqual(result.stateChanges.length, 1);
        assert.strictEqual(result.stateChanges[0].key, 'arch');
        assert.ok(result.stateChanges[0].value === 127 || result.stateChanges[0].value === 255);
    });

    it('rejects typed-array and DataView NaN bit probes without writing state', async function () {
        for (const code of [EXPLOIT, FLOAT64_EXPLOIT, DATAVIEW_EXPLOIT]) {
            const result = await execute(createVM(), code, {
                network: 'regtest', blockContext: CONTEXT,
            });
            assert.strictEqual(result.success, false);
            assert.match(result.error, /(Float32Array|Float64Array|d\.setFloat32).*(constructor|function)/);
            assert.deepStrictEqual(result.stateChanges, []);
        }
    });
});
