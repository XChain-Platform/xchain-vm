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
 * Nesting a native walks by recursion. The limit is a fixed number, so a value past it
 * ends in the same error however it reached the native, on every platform.
 ********************************************************************/
// @ts-nocheck
'use strict';

const { boundedDepth } = require('./checks.js');

// A value may nest 256 levels, and 528 things may run at once.
const PAST = 350, PAST_LEVELS = 600, WITHIN = 60;
const nest = (n) => 'var deep=[];for(var i=0;i<' + n + ';i++)deep=[deep];';
const text = (n) => '"[".repeat(' + n + ')+"]".repeat(' + n + ')';
const cases = (program, clean) => ({ check: boundedDepth, programs: { hole: program(PAST), shallow: program(WITHIN), clean } });

const REVIVED = 'function(k,v){return v}';
const chain = (n, link) => 'var o="z";for(var i=0;i<' + n + ';i++){let q=o;o={};o.toString=' + link + '}return String(o);';
const parsed = (n, name) => 'String.prototype.' + name + '=function(){return 65};JSON.parse(' + text(n) + ',' + REVIVED + ');return "ok";';
const forged = (n) => 'var J=JSON,A=' + text(n) + ';globalThis.JSON={stringify:function(){return "[\\"k\\","+A+"]"},parse:J.parse};' +
    'xchain.state.set("k","v");globalThis.JSON=J;return 1;';
const sent = (n) => 'var J=JSON,A=' + text(n) + ';globalThis.JSON={stringify:function(){' +
    'return "[{\\"destination\\":\\"d\\",\\"tick\\":\\"T\\",\\"quantity\\":\\"1\\",\\"memo\\":"+A+"}]"},parse:J.parse};' +
    'xchain.emit.send({destination:"d",tick:"T",quantity:"1"});globalThis.JSON=J;return 1;';
const bound = (n) => 'function f(){}var b=f;for(var i=0;i<' + n + ';i++)b=b.bind();return ({}) instanceof b;';

module.exports = [
    { title: 'bounds the reviver walk over a value the reviver places',
        ...cases((n) => nest(n) + 'JSON.parse(\'{"a":0,"b":0}\',function(k,v){if(k==="a")this.b=deep;return v});return "ok";',
            'JSON.parse(' + text(PAST) + ',' + REVIVED + ');return "ok";') },
    { title: 'bounds JSON.stringify when the space argument deepens the value',
        ...cases((n) => nest(n) + 'var o={x:1},sp=new Number(2);sp.valueOf=function(){o.x=deep;return 2};return JSON.stringify(o,null,sp).length;',
            nest(PAST) + 'return JSON.stringify({x:deep},null,2).length;') },
    { title: 'bounds flat over an element the receiver inherits',
        ...cases((n) => nest(n) + 'return [].flat.call(Object.create({0:deep,length:1}),Infinity).length;',
            nest(PAST) + 'return [deep].flat(Infinity).length;') },
    { title: 'bounds a chain of bound natives used as toString',
        check: boundedDepth, programs: { hole: chain(PAST_LEVELS, '[].join.bind([q])'), shallow: chain(WITHIN, '[].join.bind([q])'),
            clean: chain(PAST_LEVELS, 'function(){return [q].join()}') } },
    { title: 'bounds JSON.parse when charCodeAt is replaced',
        ...cases((n) => parsed(n, 'charCodeAt'), parsed(PAST, 'charCodeAz')) },
    // Within the limit the honest arguments may be sent instead, so only the end is stated.
    { title: 'bounds a state value forged through a replaced JSON', check: boundedOrHonest('"value":"v"'),
        programs: { hole: forged(PAST), clean: nest(PAST) + 'xchain.state.set("k",deep);return 1;' } },
    { title: 'bounds an emitted parameter forged through a replaced JSON', check: boundedOrHonest('"quantity":"1"'),
        programs: { hole: sent(PAST), clean: nest(PAST) + 'xchain.emit.send({destination:"d",tick:"T",quantity:"1",memo:deep});return 1;' } },
    { title: 'bounds instanceof over a chain of bound functions', check: boundedDepth,
        programs: { hole: bound(PAST), shallow: bound(WITHIN), clean: nest(PAST) + 'return JSON.stringify(deep).length;' } },
];

// The host got the arguments the contract passed, or the call ended.
function boundedOrHonest(honest) {
    return (r) => {
        const sentText = JSON.stringify([r.hole.stateChanges, r.hole.emittedActions]);
        if (r.hole.success && !sentText.includes('[[[[[[') && sentText.includes(honest)) return;
        boundedDepth(r);
    };
}
