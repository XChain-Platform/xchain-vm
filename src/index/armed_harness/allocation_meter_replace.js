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
 * XChain VM: allocation meter string builders
 *
 * The allocation meter's charges for String replace, replaceAll and concat,
 * whose result can repeat text the contract built once: a replacement per
 * match, the text before or after each match, or one long string returned by
 * every argument's toString. Each result is sized before the native builds it.
 * Contract code (a pattern's or replacement's toString, a callback, an
 * argument's toString) runs once and in the native order; a hook a pattern carries
 * is read once and called here, and its answer is the result.
 ********************************************************************/
// @ts-nocheck
'use strict';

const STRING_HELPERS = `    // ----- allocation meter: string builders -----
    var __amMatchSym = Symbol.match;
    // A hook a pattern or separator carries, read once and called as the native calls it.
    function __amHooked(hook, holder, self, arg) {
        if (typeof hook !== 'function') throw new __amTypeError(typeof hook + ' is not a function');
        return __amCall(hook, holder, self, arg);
    }
    // replace and replaceAll: the receiver, the pattern and the replacement are each
    // converted once, then the result length, from the matches and the replacement's $
    // patterns, is charged before the native builds it from those strings; a callback's
    // result is converted once as it returns and charged then. single marks replace
    // (first match only). A pattern that claims to be a RegExp is refused.
    function __amMatchSlots(orig, single) {
        return function replaceAll(pattern, replacement) {
            'use strict';
            if (this === null || this === undefined) return __amCall(orig, this);
            if (!single && __amIsObj(pattern) && pattern[__amMatchSym]) throw new __amTypeError('replaceAll must be called with a global RegExp');
            var hook = pattern === undefined || pattern === null ? undefined : pattern[__amReplaceSym];
            if (hook !== undefined && hook !== null) return __amHooked(hook, pattern, this, replacement);
            var s = __amText(this), p = __amText(pattern);
            var first = single ? __amFirstMatch(s, p) : -1;
            var k = single ? (first < 0 ? 0 : 1) : (p.length === 0 ? s.length + 1 : __amOccurrences(s, p));
            __amSlots(4 * k);
            if (typeof replacement === 'function') return __amCall(orig, s, p, __amReplaceCb(replacement));
            var r = __amText(replacement);
            __gas(__amReplaceLength(s, p, r, k, first));
            return __amCall(orig, s, p, r);
        };
    }
    // Where replace matches, scanning as the native does, or -1.
    function __amFirstMatch(s, pattern) {
        var m = pattern.length;
        __amScan(s.length, m);
        for (var i = 0; i + m <= s.length; i++) {
            var j = 0;
            while (j < m && __amCall(__amCharCodeAt, s, i + j) === __amCall(__amCharCodeAt, pattern, j)) j++;
            __amDue(j);
            if (j === m) { __amPay(); return i; }
        }
        __amPay();
        return -1;
    }
    function __amReplaceCb(fn) {
        return function() {
            'use strict';
            var r = __amText(__amApply(fn, undefined, arguments));
            __gas(r.length > 1 ? r.length : 1);
            return r;
        };
    }
    // Result length of replace and replaceAll: the receiver less the k matches, plus
    // per match the literal text and each $& (the match), $\` (the text before it)
    // and $' (the text after it). first is replace's one match position, or -1.
    function __amReplaceLength(s, pattern, r, k, first) {
        if (k === 0) return s.length > 1 ? s.length : 1;
        var lit = 0, amp = 0, pre = 0, post = 0, m = pattern.length;
        for (var i = 0; i < r.length; i++) {
            var c = __amCall(__amCharCodeAt, r, i), d = i + 1 < r.length ? __amCall(__amCharCodeAt, r, i + 1) : 0;
            if (c !== 36) { lit++; continue; }
            if (d === 36) { lit++; i++; } else if (d === 38) { amp++; i++; }
            else if (d === 96) { pre++; i++; } else if (d === 39) { post++; i++; } else lit++;
        }
        var sumPos = pre + post === 0 ? 0 : (first >= 0 ? first : __amMatchPositions(s, pattern));
        var total = s.length - k * m + k * (lit + amp * m) + pre * sumPos + post * (k * (s.length - m) - sumPos);
        return total > 1 ? total : 1;
    }
    // The sum of the positions replaceAll matches at, scanning as the native does.
    function __amMatchPositions(s, pattern) {
        var m = pattern.length, sum = 0;
        if (m === 0) return s.length * (s.length + 1) / 2;
        for (var i = 0; i + m <= s.length; i++) {
            var j = 0;
            while (j < m && __amCall(__amCharCodeAt, s, i + j) === __amCall(__amCharCodeAt, pattern, j)) j++;
            __amDue(j);
            if (j === m) { sum += i; i += m - 1; }
        }
        __amPay();
        return sum;
    }
    // String concat: the receiver and then each argument converted once, in order,
    // with each converted length charged before the native joins them.
    function __amStrConcat(self, args) {
        var s = typeof self === 'string' ? self : __amText(self);
        var parts = __amNullArray();
        for (var i = 0; i < args.length; i++) {
            var p = __amText(args[i]);
            __amDue(1 + p.length);
            parts[i] = p;
        }
        __amPay();
        return __amApply(__amConcat, s, parts);
    }
    // ----- end allocation meter output -----
`;

// The String concat return line when the observable native-input meter is not
// armed; armed beside it, the same call replaces the one in its rewritten block.
const STRING_CONCAT_EDIT = ['        }\n        __allocGas(n); return __sconcat.apply(this, arguments);',
    '        }\n        __allocGas(n); return __amStrConcat(this, arguments);'];
const ONIM_STRING_CONCAT = ['return __sconcat.apply(s, arguments);', 'return __amStrConcat(s, arguments);'];

module.exports = { STRING_HELPERS, STRING_CONCAT_EDIT, ONIM_STRING_CONCAT };
