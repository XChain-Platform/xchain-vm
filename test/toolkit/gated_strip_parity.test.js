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
 * Toolkit: every gated native surface strip is taught and warned on.
 *
 * The sandbox deletes gated BigInt and float typed arrays and neuters their
 * DataView accessors. The authoring knowledge and static gate must cover every
 * family, or a model is told nothing, the gate reports clean, and the contract
 * throws on its first execution.
 ********************************************************************/
// @ts-nocheck

const assert = require('assert');
const { KNOWLEDGE } = require('../../src/toolkit/authoring.js');
const { runGate } = require('../../src/toolkit/gate.js');
const GATED = require('../../src/sandbox/gated_surfaces.js');

// sandbox.js requires isolated-vm at the top level; load it defensively so the
// isolate-free checks below still run where the binding cannot dlopen.
let sandboxMod = null;
try { sandboxMod = require('../../src/sandbox.js'); } catch (e) { /* no isolate */ }

function wrap(body) {
    return 'module.exports = function(xchain) { ' + body + ' };';
}

function gatedHits(g) {
    return g.warnings.filter((w) => w.rule === 'gated-stripped-global');
}

function hitName(w) {
    const m = /^gated stripped name: (\S+) at line /.exec(w.message);
    return m ? m[1] : null;
}

describe('Toolkit authoring: gated surface strips', function () {
    it('teaches every gated stripped global from the sandbox definitions', function () {
        assert.deepStrictEqual(KNOWLEDGE.gatedStrippedGlobals,
            [].concat(GATED.BIGINT_SURFACE_STRIPPED_GLOBAL_NAMES,
                GATED.FLOAT_SURFACE_STRIPPED_GLOBAL_NAMES));
    });

    it('every gated stripped global and DataView method reaches the rendered hard rules', function () {
        const text = KNOWLEDGE.hardRules.join('\n');
        const names = [].concat(KNOWLEDGE.gatedStrippedGlobals, KNOWLEDGE.gatedStrippedProtoMethods);
        assert.ok(names.length >= 15, 'expected the BigInt and float strip names');
        for (const name of names) {
            assert.ok(new RegExp('\\b' + name + '\\b').test(text),
                'the hard rules never name the gated stripped name ' + name);
        }
    });

    it('the taught DataView methods equal every sandbox gated family', function () {
        if (!sandboxMod || !sandboxMod.BIGINT_SURFACE_STRIPPED_PROTO_METHODS) return this.skip();
        assert.deepStrictEqual(
            KNOWLEDGE.gatedStrippedProtoMethods.slice().sort(),
            [].concat(sandboxMod.BIGINT_SURFACE_STRIPPED_PROTO_METHODS,
                sandboxMod.FLOAT_SURFACE_STRIPPED_PROTO_METHODS).map((m) => m.method).sort());
    });

    it('the taught global names cover every global the sandbox can delete', function () {
        if (!sandboxMod || !sandboxMod.STRIPPED_GLOBAL_NAMES) return this.skip();
        assert.deepStrictEqual(
            [].concat(KNOWLEDGE.strippedGlobals, KNOWLEDGE.gatedStrippedGlobals).sort(),
            [].concat(sandboxMod.STRIPPED_GLOBAL_NAMES,
                sandboxMod.BIGINT_SURFACE_STRIPPED_GLOBAL_NAMES,
                sandboxMod.FLOAT_SURFACE_STRIPPED_GLOBAL_NAMES).sort());
    });
});

describe('Toolkit gate: gated surface strip warnings', function () {
    it('warns on a BigInt typed-array global without changing the verdict', function () {
        const base = runGate(wrap('return xchain.state.get("a");'));
        const g = runGate(wrap('var a = new BigInt64Array(1); var b = BigUint64Array; return xchain.state.get("a");'));
        assert.strictEqual(g.ok, base.ok, 'the gated strip must stay a warning, never a blocking error');
        assert.deepStrictEqual(gatedHits(g).map((w) => hitName(w)).sort(),
            ['BigInt64Array', 'BigUint64Array']);
        assert.ok(gatedHits(g).every((w) => w.severity === 'warning' && w.line === 1));
    });

    it('warns on a DataView BigInt accessor', function () {
        const g = runGate(wrap('var dv = xchain.state.get("dv"); return dv.getBigInt64(0) + dv["setBigUint64"];'));
        assert.deepStrictEqual(gatedHits(g).map((w) => hitName(w)).sort(),
            ['getBigInt64', 'setBigUint64']);
    });

    it('warns on every float typed-array global without changing the verdict', function () {
        const base = runGate(wrap('return xchain.state.get("a");'));
        const g = runGate(wrap('return [Float16Array, Float32Array, Float64Array];'));
        assert.strictEqual(g.ok, base.ok, 'the float strip must stay a warning');
        assert.deepStrictEqual(gatedHits(g).map((w) => hitName(w)).sort(),
            ['Float16Array', 'Float32Array', 'Float64Array']);
    });

    it('warns on every DataView float accessor', function () {
        const methods = ['getFloat16', 'getFloat32', 'getFloat64',
            'setFloat16', 'setFloat32', 'setFloat64'];
        const body = methods.map((name) => 'dv.' + name + '(0);').join('');
        const g = runGate(wrap('var dv = xchain.state.get("dv");' + body));
        assert.deepStrictEqual(gatedHits(g).map((w) => hitName(w)).sort(), methods.sort());
    });

    it('does not warn on a contract-local binding of the same name', function () {
        const g = runGate(wrap('var BigInt64Array = 1; return BigInt64Array;'));
        assert.strictEqual(gatedHits(g).length, 0);
    });
});
