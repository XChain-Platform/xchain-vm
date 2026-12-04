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
 * XChain VM: parse argument meter
 *
 * Prices parseInt and parseFloat beside the string receiver and observable
 * native-input meters, which charge a flat 100,000 gas per call. It edits no
 * harness line of its own: armed beside either meter, it replaces that
 * meter's parse wrapper text. The replacement converts a non-string argument
 * once, charges a fixed base plus the converted length at the string receiver
 * meter's rate of one gas per character, and hands the converted string to the
 * native, so a toString that answers differently on a second call cannot
 * widen the parse after the charge. A primitive string already paid its length
 * in the outer global wrapper, so it adds only the base. Coercion order and
 * results stay the native's: one ToString of the argument, then the native's
 * own radix conversion.
 ********************************************************************/
// @ts-nocheck
'use strict';

const LABEL = 'parse argument meter';
const PARSE_BASE_GAS = 100;
const PARSE_EDIT_FROM = '        var orig = globalThis[nm];';
const FLAT_PARSE_EDIT_TO = "        var orig = globalThis[nm]; if (typeof orig === 'function' && " +
    "(nm === 'parseInt' || nm === 'parseFloat')) { " +
    'var base = orig; orig = function() { if (new.target) return new base(...arguments); ' +
    '__gas(100000); return base.apply(this, arguments); }; }';
const PRICED_PARSE_EDIT_TO = "        var orig = globalThis[nm]; if (typeof orig === 'function' && " +
    "(nm === 'parseInt' || nm === 'parseFloat')) { " +
    'var base = orig; orig = function(s) { if (new.target) return new base(...arguments); ' +
    '__gas(' + PARSE_BASE_GAS + "); var t = typeof s === 'string' ? s : __sconcat.call('', s); " +
    'if (t !== s) __allocGas(t.length); return base.call(this, t, arguments[1]); }; }';

// Swap one meter's flat parse wrapper for the priced one, refusing a meter whose
// parse edit is missing, repeated or no longer the flat text this rule replaces.
function repriceParseEdits(label, edits) {
    let hits = 0;
    const out = edits.map(([from, to]) => {
        if (from !== PARSE_EDIT_FROM) return [from, to];
        if (to !== FLAT_PARSE_EDIT_TO)
            throw new Error('xchain-vm: ' + label + ' parse edit no longer carries the flat charge');
        hits++;
        return [from, PRICED_PARSE_EDIT_TO];
    });
    if (hits !== 1) throw new Error('xchain-vm: ' + label + ' parse edit matched ' + hits + ' times');
    return out;
}

module.exports = {
    LABEL, EDITS: [], HELPERS: '',
    PARSE_BASE_GAS, PARSE_EDIT_FROM, FLAT_PARSE_EDIT_TO, PRICED_PARSE_EDIT_TO,
    repriceParseEdits,
};
