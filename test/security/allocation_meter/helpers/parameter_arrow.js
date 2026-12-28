/*********************************************************************
 *
 * Copyright © 2025–2026 Dankest, LLC
 * Based on XChain Platform by Dankest, LLC – https://dankest.llc
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * This file is part of XChain Platform. Licensed under the GNU Affero
 * General Public License v3.0 or later; see LICENSE.md.
 *
 **********************************************************************
 * The one function a contract can reach that it did not write
 *
 * Under the native depth rule a parameter list that runs code runs in an arrow inside its
 * function (src/metering/native_depth_params.js), and caller gives that arrow. It runs
 * once: a second call ends the run (test/security/native_depth/parameter_arrow.test.js).
 ********************************************************************/
'use strict';

// How its text starts, whatever the list.
const PARAMETER_ARROW = '({[(__gaspo ? __gaspo = 0 : __depth_enter(1000000000), "length")]: __gaspq}, ';

module.exports = { PARAMETER_ARROW };
