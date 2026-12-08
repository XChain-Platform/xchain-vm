/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 **********************************************************************
 * A V8-only token ends the depth scans early, so a compile overflow
 * past it is a verdict, never a host fault.
 ********************************************************************/
'use strict';

const assert = require('assert');
const ivm = require('isolated-vm');
const { isHostStackOverflow, MAX_CODE_SIZE } = require('../../../../src/lint-core.js');
const { HostFaultError } = require('../../../../src/errors.js');
const { validateSyntax } = require('../../../../src/syntax.js');

// Open with an ES2021 numeric separator: V8 compiles it, the ES2020 acorn tokenizer stops there.
const parenSource = (n) => 'var x = 1_000;\nvar y = ' + '('.repeat(n) + '1' + ')'.repeat(n) + ';';
const arraySource = (n) => 'var x = 1_000;\nvar y = ' + '['.repeat(n) + ']'.repeat(n) + ';';
const OVERFLOW_DEPTH = 30000;
const SHALLOW_DEPTH = 200;
const REFUSAL = 'unsupported syntax (ES2020 maximum): Identifier directly after number (1:9)';

const ARMED = {
    enforceBannedAsync: true, enforceLintHardening: true, enforceBannedGenerator: true,
    enforceBannedWasm: true, enforceLintGlobalAlias: true, enforceLintOptionalChain: true,
    enforceBannedWith: true, enforceLintNestingDepth: true, enforceLintDestructure: true,
    enforceBannedRest: true, enforceLintSyntaxDepth: true, enforceLintRegexGroupDepth: true
};

// Compile with the real isolate, as checkV8Syntax does, and return what it threw.
function compileError(code) {
    const isolate = new ivm.Isolate({ memoryLimit: 8 });
    try {
        isolate.compileScriptSync(code);
        return null;
    } catch (e) {
        return e;
    } finally {
        isolate.dispose();
    }
}

// Load syntax.js with a compile overflow and a tokenizer that throws `tokenizerError`.
function withOverflowAndTokenizerError(tokenizerError, run) {
    const ivmPath = require.resolve('isolated-vm');
    const regexPath = require.resolve('../../../../src/lint-core/regex_group_depth.js');
    const syntaxPath = require.resolve('../../../../src/syntax.js');
    const saved = new Map([[ivmPath, require.cache[ivmPath]], [regexPath, require.cache[regexPath]],
        [syntaxPath, require.cache[syntaxPath]]]);
    const regex = require(regexPath);
    require.cache[ivmPath] = { id: ivmPath, filename: ivmPath, loaded: true, exports: {
        Isolate: function () {
            return {
                compileScriptSync: function () { throw new RangeError('Maximum call stack size exceeded'); },
                dispose: function () {}
            };
        }
    } };
    require.cache[regexPath] = { id: regexPath, filename: regexPath, loaded: true, exports: {
        ...regex,
        boundedTokenizer: function () { throw tokenizerError; }
    } };
    delete require.cache[syntaxPath];
    try {
        return run(require(syntaxPath));
    } finally {
        for (const [path, entry] of saved) {
            if (entry) require.cache[path] = entry;
            else delete require.cache[path];
        }
    }
}

describe('deploy-lint: compile overflow past a tokenizer error', function () {
    this.timeout(30000);

    for (const [shape, source] of [['parens', parenSource], ['arrays', arraySource]]) {
        it('refuses the ' + shape + ' reproducer with the shallow verdict instead of a host fault', function () {
            const deep = source(OVERFLOW_DEPTH);
            assert.ok(Buffer.byteLength(deep) <= MAX_CODE_SIZE, 'reproducer must fit the deploy size cap');
            const control = compileError(deep);
            assert.ok(isHostStackOverflow(control), 'control: the real compile must overflow, got ' + control);
            assert.strictEqual(compileError(source(SHALLOW_DEPTH)), null, 'control: the shallow twin compiles');

            const expected = { valid: false, error: REFUSAL };
            assert.deepStrictEqual(validateSyntax(source(SHALLOW_DEPTH), ARMED), expected);
            assert.deepStrictEqual(validateSyntax(deep, ARMED), expected);
            assert.deepStrictEqual(validateSyntax(deep), expected);
        });
    }

    it('keeps the host fault when the full tokenization itself overflows', function () {
        withOverflowAndTokenizerError(new RangeError('Maximum call stack size exceeded'), (syntax) => {
            assert.throws(() => syntax.validateSyntax('var x = 1;', {
                ...ARMED, enforceLintNestingDepth: false, enforceLintSyntaxDepth: true
            }), (e) => e instanceof HostFaultError);
        });
    });
});
