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
 * Natives that make a large value first and pay for it later, or pay less than a quarter
 * of its bytes. A result past an engine limit shows the order without building anything.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const { REFUSED, paidOver } = require('./checks.js');

const LONG = 'var big="x".repeat(600000),as="a".repeat(1000);';
const tried = (setup, expression) => setup + 'try{return (' + expression + ').length}' + REFUSED;

// The clean twin is charged first, so it runs out of gas; the hole must end too, and
// never on an engine size error.
function chargedFirst(r) {
    assert.match(String(r.clean.error), /^out_of_gas/);
    assert.ok(!r.hole.success || /^"refused: (?!Invalid string|Array buffer|Invalid array|Invalid typed)/.test(r.hole.returnValue),
        'reached the native: ' + r.hole.returnValue);
}
const order = (hole, clean) => ({ check: chargedFirst, programs: { hole, clean } });

// The gas a run pays for one more element, times ten rounds of 2000 more elements.
function perElement(gas) {
    return (r) => {
        const paid = (r.wide.gasUsed - r.wideBase.gasUsed - (r.hole.gasUsed - r.clean.gasUsed)) / 20000;
        for (const name of Object.keys(r)) assert.strictEqual(r[name].success, true, r[name].error);
        assert.ok(paid >= gas, 'paid ' + paid + ' gas an element, needs ' + gas);
    };
}
const sized = (make, call) => {
    const program = (n, body) => 'var a=' + make(n) + ';for(var i=0;i<10;i++)' + body + 'return 1;';
    return { hole: program(1000, call), clean: program(1000, 'try{throw 7}catch(e){}'),
        wide: program(3000, call), wideBase: program(3000, 'try{throw 7}catch(e){}') };
};
const wideJoin = 'var a=new Int32Array(80000).fill(-2147483648);return a.join("").length;';

module.exports = [
    { title: 'charges a typed array length given as text before the native',
        ...order(tried('', 'new Uint8Array("99999999999")'), tried('', 'new Uint8Array(99999999999)')) },
    { title: 'sizes replaceAll before the native for a pattern that claims a match hook',
        ...order(tried(LONG, 'as.replaceAll({[Symbol.match]:true,flags:"g",toString:function(){return "a"}},big)'),
            tried(LONG, 'as.replaceAll("a",big)')) },
    { title: 'sizes replaceAll before the native under a getter replace hook that is undefined',
        ...order(tried(LONG + 'String.prototype.__defineGetter__(Symbol.replace,function(){return undefined});', 'as.replaceAll("a",big)'),
            tried(LONG, 'as.replaceAll("a",big)')) },
    // A block time below the byte meter's start leaves the other rules on.
    { title: 'sizes JSON.stringify before the native at a block time below the hook gate',
        check: chargedFirst, programs: {
            hole: { body: tried('var big="x".repeat(600000);', 'JSON.stringify(Array(1000).fill(big))'), timestamp: 1000 },
            clean: tried('var big="x".repeat(600000);', 'JSON.stringify(Array(1000).fill(big))') } },
    // Four bytes a gas is the target: a work list of 8 bytes an element needs 2 gas.
    { title: 'charges the work list of a sort with a comparator', check: perElement(2),
        programs: sized((n) => 'Array(' + n + ').fill(1)', 'try{a.sort(function(){throw 7})}catch(e){}') },
    // An 8 byte list slot and 1 byte of result an element.
    { title: 'charges the kept list of a typed array filter', check: perElement(2.25),
        programs: sized((n) => 'new Uint8Array(' + n + ').fill(1)', 'try{a.filter(Boolean)}catch(e){}') },
    // 47 gas a key when written, against about 60 bytes a key.
    { title: 'charges the key list of a stringify property list', check: paidOver(1000 * 15), programs: {
        hole: 'var k=[];for(var i=0;i<1000;i++)k.push("k"+i);JSON.stringify({},k);return 1;',
        clean: 'var k=[];for(var i=0;i<1000;i++)k.push("k"+i);return 1;' } },
    // Seen only in the heap: refused with 880,000 characters already built, or without them.
    { title: 'refuses a typed array join before its text exists',
        programs: { hole: { body: wideJoin, ceiling: 900000 }, clean: { body: wideJoin, ceiling: 430000 } },
        check(r, heap) {
            assert.match(String(r.hole.error), /^out_of_gas/);
            assert.match(String(r.clean.error), /^out_of_gas/);
            const extra = Math.min(...heap.hole) - Math.max(...heap.clean);
            assert.ok(extra < 440000, 'heap holds ' + extra + ' more bytes than a refusal before the call');
        } },
];
