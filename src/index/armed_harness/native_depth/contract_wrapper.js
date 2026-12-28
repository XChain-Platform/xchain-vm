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
 * Contract wrapper under the native depth rule
 *
 * The wrapper runs after the contract body, so it takes JSON, Array.isArray and
 * Error before the body can replace them. Same lines, same behaviour otherwise.
 ********************************************************************/
'use strict';

const REWRITES = [
    ['    var module = { exports: {} };\n',
        '    var __JSON = JSON, __isArray = Array.isArray, __Error = Error; var module = { exports: {} };\n'],
    ['JSON.stringify(', '__JSON.stringify('],
    ['Array.isArray(', '__isArray('],
    ['new Error(', 'new __Error('],
    ["__metaJson.charAt(0) !== '{'", "__metaJson[0] !== '{'"],
];

function captureWrapper(wrapper) {
    return REWRITES.reduce((text, [from, to]) => {
        const parts = text.split(from);
        if (parts.length === 1) throw new Error('xchain-vm: native depth wrapper rewrite matched nothing: ' + from.trim());
        return parts.join(to);
    }, wrapper);
}

module.exports = { captureWrapper };
