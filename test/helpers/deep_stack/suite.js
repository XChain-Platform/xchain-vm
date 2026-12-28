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
 * A describe for test files that switch rules or inspect the engine in their own process
 * and run contracts under the native depth rule:
 *
 *   const { describe } = require('../helpers/deep_stack/suite.js')(__filename);
 *
 * Such a file cannot reach into the worker the rule runs contracts in, so the whole file
 * runs once on a thread of the same kind (run_suite.js). Here its tests keep their titles
 * and report how they ended there; the hooks run there only.
 ********************************************************************/
// @ts-nocheck
'use strict';

const path = require('path');
const { fork } = require('child_process');
const { onDeepStack } = require('../../../src/deep_stack/limits.js');

const RUN_SCRIPT = path.join(__dirname, 'run_script.js');
const RUN_SUITE = path.join(__dirname, 'run_suite.js');
const HOOKS = ['_beforeAll', '_beforeEach', '_afterAll', '_afterEach'];

function runFile(file, timeout) {
    return new Promise((resolve, reject) => {
        const child = fork(RUN_SCRIPT, [RUN_SUITE, file, String(timeout)]);
        let report = null;
        child.on('message', (message) => { report = message; });
        child.on('error', reject);
        child.on('exit', (code, signal) => {
            if (report === null) return reject(new Error(file + ' ended without a report: ' + (signal || code)));
            const ends = new Map();
            for (const [title, ...end] of report.outcomes) ends.set(title, (ends.get(title) || []).concat([end]));
            resolve({ ends, broken: report.broken });
        });
    });
}

// Report the next end of this title; a test that never ran there fails here.
function settle(context, { ends, broken }, title) {
    const [state, detail] = (ends.get(title) || []).shift() || ['missing'];
    if (state === 'pending') return context.skip();
    if (state === 'pass') return undefined;
    const error = new Error(state === 'missing' ? 'did not run on the deep stack: ' + title + ' ' + broken.join('; ') : detail);
    error.stack = error.message;
    throw error;
}

function dropHooks(suite) {
    for (const hooks of HOOKS) suite[hooks] = [];
    suite.suites.forEach(dropHooks);
}

module.exports = function deepSuite(file) {
    if (onDeepStack()) return { describe: global.describe };
    let run = null;
    const mirror = (suite) => {
        const timeout = suite.parent.timeout();
        dropHooks(suite);
        suite.eachTest((test) => {
            if (test.isPending()) return;
            test.fn = async function () { settle(this, await run, test.fullTitle()); };
            test.async = 0;
            test.sync = true;
        });
        suite.beforeAll('runs this file on the deep stack', function () {
            this.timeout(0);
            run = run || runFile(file, timeout);
            return run;
        });
        return suite;
    };
    const describe = (title, body) => mirror(global.describe(title, body));
    describe.skip = global.describe.skip;
    describe.only = (title, body) => mirror(global.describe.only(title, body));
    return { describe };
};
