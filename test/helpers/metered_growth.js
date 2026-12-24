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
 * Small contracts whose metered text is far longer than their source: every nested
 * function repeats the text of the ones inside it.
 ********************************************************************/
'use strict';

const wrap = (body) => 'module.exports=function(){var a,b,c;return 1;' + body + '};';

function nested(open, close, depth, unit, bytes) {
    const build = (n) => wrap(open.repeat(depth) + 'a<b;' + unit.repeat(n) + close.repeat(depth));
    return build(Math.max(0, Math.floor((bytes - build(0).length) / unit.length)));
}

// Two deployable sources: one whose metered text is limit characters long, and one a
// character longer. size meters a source under the rules in question.
function edge(size, limit, unit = '()=>1;', depth = 25) {
    const source = (units, pad) => "var P='" + 'p'.repeat(pad) + "';" + wrap('function f(){'.repeat(depth) + 'a<b;' +
        unit.repeat(units) + '}'.repeat(depth));
    // The text grows by nearly the same length for every unit, so a few steps along that line
    // reach the most units that fit.
    const perUnit = (size(source(300, 0)) - size(source(100, 0))) / 200;
    let units = 300, room = limit - size(source(units, 0));
    while (room < 0 || room >= perUnit) {
        units += Math.floor(room / perUnit) || Math.sign(room);
        room = limit - size(source(units, 0));
    }
    return [source(units, room), source(units, room + 1)];
}

module.exports = {
    wrap,
    nested,
    edge,
    // Control characters, which the kept function text writes out at six times their length.
    CONTROLS: '"' + String.fromCharCode(1, 2, 3, 4, 5, 6, 7, 8).repeat(4) + '";',
    // Never compiles under the 8 MB heap limit. Under the allocation meter the text of
    // the 1105 and the longer FUNCTIONS is over its size limit. The function text of the others is
    // paid for, or left out where no call can pay.
    ARROWS_232: wrap('x=>'.repeat(60) + '(a<b)'),
    ARROWS_270: nested('()=>{', '}', 20, ';', 270),
    FUNCTIONS_4K: nested('function f(){', '}', 25, '()=>1;', 4096),
    ARROWS_1105: nested('()=>{', '}', 20, ';', 1105),
    FUNCTIONS_16K: nested('function f(){', '}', 25, '()=>1;', 16384),
    // Below that meter its full metered text is longer than the longest string the engine can hold.
    FUNCTIONS_64K: nested('function f(){', '}', 25, '()=>1;', 65536),
    // Under the 8 MB heap limit an arm64 host aborts on this one and an x86-64 host loses the isolate.
    ABORTS_WORKER: 'var module;' + wrap('class A{m(){()=>{try{typeof '.repeat(6) + 'class A{m(){a<b;' +
        'if(a);'.repeat(613) + '}}' + '}finally{}}}}'.repeat(6)),
    // The same shape at half the length: an arm64 host refuses it at run time, an x86-64 host loses the isolate.
    SPLITS_HOSTS: 'var module;' + wrap('class A{m(){()=>{try{typeof '.repeat(6) + 'class A{m(){a<b;' +
        'if(a);'.repeat(290) + '}}' + '}finally{}}}}'.repeat(6)),
};
