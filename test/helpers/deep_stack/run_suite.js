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
 * Runs one test file on the deep stack thread and posts how each test ended. Started by
 * suite.js through run_script.js, with the file and the default timeout as arguments.
 ********************************************************************/
'use strict';

const { parentPort } = require('worker_threads');
const mochaModule = require('mocha');

// Mocha 12 is an ES module, whose class is its default export; older versions export the class.
const Mocha = mochaModule.default || mochaModule;

const [file, timeout] = process.argv.slice(2);
const text = (error) => String((error && (error.stack || error.message)) || error);
const outcomes = [], broken = [];

const mocha = new Mocha({ timeout: Number(timeout), reporter: function () {} });
mocha.addFile(file);
const runner = mocha.run(() => {
    parentPort.postMessage({ outcomes, broken });
    process.exitCode = 0;
});
runner.on('pass', (test) => outcomes.push([test.fullTitle(), 'pass']));
runner.on('pending', (test) => outcomes.push([test.fullTitle(), 'pending']));
// A failed hook has no test of its own; its text explains the tests that never ran.
runner.on('fail', (test, error) => (test.type === 'hook' ? broken.push(test.fullTitle() + ': ' + text(error))
    : outcomes.push([test.fullTitle(), 'fail', text(error)])));
