/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 **********************************************************************
 * A compile overflow past an early tokenizer stop that acorn parses
 * must keep its host fault halt, never become a pass.
 ********************************************************************/
'use strict';

const assert = require('assert');
const { execFileSync } = require('child_process');
const path = require('path');
const { HostFaultError } = require('../../../../src/errors.js');

// Load syntax.js with a compile overflow and a tokenizer that stops on a SyntaxError.
function withOverflowAndTokenizerStop(run) {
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
        boundedTokenizer: function () { throw new SyntaxError('Unterminated regular expression (1:1)'); }
    } };
    delete require.cache[syntaxPath];
    try {
        return run(require(syntaxPath));
    } finally {
        for (const [p, entry] of saved) {
            if (entry) require.cache[p] = entry;
            else delete require.cache[p];
        }
    }
}

// Run in a fresh process at the default stack: a JIT-warm acorn parses tails the isolate
// compile overflows on, and the warm-up must not depend on what mocha ran before.
const CHILD = `
    const assert = require('assert');
    const ivm = require('isolated-vm');
    const { lintSource, isHostStackOverflow } = require('./src/lint-core.js');
    const { validateSyntax } = require('./src/syntax.js');
    const { HostFaultError } = require('./src/errors.js');
    const source = (n) => 'var a, b, x;\\nx = a ? {} : {} / 2;\\n' + 'if(a){}' + 'else if(a){}'.repeat(n);
    const compileOverflows = (code) => {
        const isolate = new ivm.Isolate({ memoryLimit: 8 });
        try { isolate.compileScriptSync(code); return false; }
        catch (e) { if (isHostStackOverflow(e)) return true; throw e; }
        finally { isolate.dispose(); }
    };
    const acornPasses = (code) => {
        try { return lintSource(code).errors.length === 0; }
        catch (e) { if (isHostStackOverflow(e)) return false; throw e; }
    };
    for (let i = 0; i < 50; i++) lintSource(source(300));
    const n = [1800, 1900, 2000, 2100, 2200, 2400, 2600, 2800, 3000]
        .find((k) => compileOverflows(source(k)) && acornPasses(source(k)));
    assert.ok(n, 'control: no tail where the real compile overflows and a warm acorn passes');
    const opts = { enforceLintTokenizerComplete: false };
    let verdict;
    try { verdict = validateSyntax(source(n), opts); }
    catch (e) {
        assert.ok(e instanceof HostFaultError, 'expected a HostFaultError, got ' + e);
        assert.ok(e.message.startsWith('syntax validation stack overflow: '), e.message);
        process.stdout.write('halt at n=' + n);
        process.exit(0);
    }
    assert.fail('n=' + n + ': a source V8 cannot compile returned ' + JSON.stringify(verdict));
`;

describe('deploy-lint: compile overflow past an acorn-valid tokenizer stop', function () {
    it('keeps the host fault when acorn passes a source the tokenizer stopped on', function () {
        withOverflowAndTokenizerStop((syntax) => {
            assert.throws(() => syntax.validateSyntax('var x = 1;', { enforceLintTokenizerComplete: false }),
                (e) => e instanceof HostFaultError &&
                    e.message === 'syntax validation stack overflow: Maximum call stack size exceeded');
        });
    });

    it('keeps the host fault instead of accepting the ternary-brace else-if overflow', function () {
        this.timeout(60000);
        let out;
        try {
            out = execFileSync(process.execPath, ['-e', CHILD], {
                cwd: path.resolve(__dirname, '../../../..'), timeout: 50000, stdio: 'pipe', encoding: 'utf8'
            });
        } catch (e) {
            throw new Error(String(e.stderr || e.message).split('\n').filter(Boolean).slice(0, 6).join('\n'));
        }
        if (!/^halt at n=\d+$/.test(out)) throw new Error('unexpected child output: ' + out);
    });
});
