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
 * XChain VM: contract source and return value
 *
 * Builds the compiled wrapper source and decodes the contract return value.
 ********************************************************************/
// @ts-nocheck

const { CONTRACT_WRAPPER, CONTRACT_WRAPPER_HARDENED } = require('../contract_wrapper.js');
const { RESERVED_IDENTIFIERS } = require('../../metering/reserved_identifiers.js');
const { captureWrapper } = require('../armed_harness/native_depth/contract_wrapper.js');

const MAX_RETURN_VALUE_UNITS = 65536;

// A strict wrapper shows a contract function that reads .caller nothing of itself. The
// contract body is compiled apart, so it keeps its own mode.
const strict = (wrapper, on) => (on ? wrapper.replace(') {', ") { 'use strict';") : wrapper);
// Under the native depth rule the wrapper takes its natives before the contract body runs.
const CAPTURED = captureWrapper(CONTRACT_WRAPPER), CAPTURED_HARDENED = captureWrapper(CONTRACT_WRAPPER_HARDENED);

// Under the allocation meter the helpers move from the global object, where a computed key
// can read them, to script-level names. Both the metered contract and the harness reach a
// script-level name, and nothing a contract may write can: the names are reserved.
const HIDE_HELPERS = 'const ' + RESERVED_IDENTIFIERS.map((n) => n + ' = globalThis.' + n).join(', ') + '; ' +
    RESERVED_IDENTIFIERS.map((n) => 'delete globalThis.' + n + ';').join(' ') + ' ';

function buildContractSource(opts, meteredCode, wrapperHardened, allocationMeterOn, capturedWrapper) {
        const hidden = allocationMeterOn ? HIDE_HELPERS : '';
        const hardened = capturedWrapper ? CAPTURED_HARDENED : CONTRACT_WRAPPER_HARDENED;
        const legacy = capturedWrapper ? CAPTURED : CONTRACT_WRAPPER;
        // VM_LINT_HARDENING (gated): pass the control bindings as IIFE
        // PARAMETERS so they never enter the global lexical scope where the
        // Function-constructed contract body could read or shadow them
        // (see CONTRACT_WRAPPER_HARDENED). Pre-gate the legacy script-level
        // `let` form compiles byte-identical to the historical source.
        const escapedCode = JSON.stringify(meteredCode);
        const escapedMethod = JSON.stringify(opts.method || 'default');
            return hidden + (wrapperHardened
            ? strict(hardened, allocationMeterOn) + '(' +
                  escapedCode + ', ' +
                  escapedMethod + ', ' +
                  JSON.stringify(Boolean(opts.isCrossCall)) + ', ' +
                  JSON.stringify(Boolean(opts.readManifest)) + ');\n'
            : 'let __contractCode = ' + escapedCode + ';\n' +
              'let __methodName = ' + escapedMethod + ';\n' +
              'let __isCrossCall = ' + JSON.stringify(Boolean(opts.isCrossCall)) + ';\n' +
              'let __readManifest = ' + JSON.stringify(Boolean(opts.readManifest)) + ';\n' +
              strict(legacy, allocationMeterOn));
}

function extractReturnValue(rawReturn) {
    let returnValue = null;
    let serializedLength = 0;
        // The contract wrapper JSON-serializes non-null return values
        // with a \x02 prefix inside the isolate
        if (rawReturn !== undefined && rawReturn !== null) {
            if (typeof rawReturn === 'string' && rawReturn.charCodeAt(0) === 0x02) {
                const serialized = rawReturn.substring(1);
                serializedLength = serialized.length;
                returnValue = serialized.length > MAX_RETURN_VALUE_UNITS
                    ? serialized.substring(0, MAX_RETURN_VALUE_UNITS) : serialized;
            } else {
                try {
                    const serialized = JSON.stringify(rawReturn);
                    if (serialized !== undefined) {
                        serializedLength = serialized.length;
                        returnValue = serialized.length > MAX_RETURN_VALUE_UNITS
                            ? serialized.substring(0, MAX_RETURN_VALUE_UNITS) : serialized;
                    }
                } catch (e) {
                    returnValue = null;
                }
            }
        }
    return {
        returnValue,
        returnOversize: serializedLength > MAX_RETURN_VALUE_UNITS,
    };
}

module.exports = { MAX_RETURN_VALUE_UNITS, buildContractSource, extractReturnValue };
