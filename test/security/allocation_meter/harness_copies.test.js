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
 * No armed harness code makes an array or object from contract data without paying first
 *
 * helpers/growing_sites.js lists every growing allocation in the armed harness that did
 * not come from a charged maker of charged_copies.js. Each must be in EXCEPTIONS, under
 * the reason its size is constant or its input already paid; a new one fails here until
 * it uses a charged maker. The rest pins the makers and the strict pass themselves.
 ********************************************************************/
// @ts-nocheck
'use strict';

const assert = require('assert');
const select = require('../../../src/index/armed_harness/select.js');
const { strictPass, proveStrictPass } = require('../../../src/index/armed_harness/allocation_surface/strict_pass.js');
const { COPY_HELPERS } = require('../../../src/index/armed_harness/allocation_surface/charged_copies.js');
const allocationRule = require('../../../src/index/armed_harness/allocation_meter.js');
const { ALLOCATION_SLOT_GAS } = require('../../../src/metering/allocation_costs.js');
const { growingSites } = require('./helpers/growing_sites.js');
const { createVM, execute } = require('../../fuzz/helpers/harness.js');

const EXCEPTIONS = {
    'the makers themselves': ['__amCopy | { __proto__: null }', '__amNullArray | []', '__amStore | o[k] ='],
    'one entry, or a number of entries the harness fixes': ['__stackError | []', '__amCallback | {}', '__onPath | path[d - 1] =', '__tnDefer | {}',
        '__amWorded | []', '__amIterFor | {}', '__amIterFor | w[__amIterSym] =', '__amKeyOf | __ownNames(lit)', '__amKeyOf | __ownSyms(lit)'],
    'one entry per call that is running, which the depth limit bounds': ['__nstDepthEnter | { __proto__: null }',
        '__nstDepthEnter | __nstTokens[__nstActN] =', '__nstDepthEnter | __nstActs[__nstActN++] =',
        '__nstDepthExit | __nstTokens[__nstActN] =', '__nstHold | __nstHolds[__nstHoldN++] ='],
    'runs once, before any contract code': ['__adoptStatics | __ownNames(Orig)', '__adoptStatics | __ownSyms(Orig)', '__amLock | []',
        '__amLock | __amLocks[__amLocks.length] =', '__amLockStatics | __ownNames(f)', '__amStaticKeys | __ownNames(f)', '__amStaticKeys | __ownSyms(f)'],
    'a list or object that starts empty; each store into it is paid first': ['__amObjectMaker | []', '__amDescriptors | {}', '__amFromEntries | {}', '__amGrouped | []',
        '__amGrouped | { __proto__: null }', '__amEach(items, 2, | []', '__amEach(items, 2, | r[key] =', '__amToList | []', '__amArrayFrom | []', '__amArrayOf | []',
        '__amRevive | {}', '__amSliced | []', '__amConcatenated | []', '__amCallback | []', '__amMapped | []', '__amCopied | []', '__amSetAt | o[k] =', '__amSpliced | []', '__amFlatCopy | []'],
    'an empty list for a call the native refuses': ['__amViewSetter | []'],
    'an element of a view, whose room is paid for': ['__amViewSetter | this[at + i] ='],
    'as long as an argument list the caller paid for': ['__amNumbers | args[i] =', 'apply() | c[i] =', 'orig= | ...arguments', '__lockMethod(globalThis, nm, | ...arguments',
        'wrapped | ...args', 'wrapped | args[i] =', '__amArgText | args[i] ='],
    'grown one charged slot or key at a time': ['__nstArrspread | []', '( | []', "__lockGlobal('__objspread', | {}", '__rsfPropertyList | { __proto__: null }',
        '__rsfPropertyList | seen[item] =', '__amList | []', '__amAssignInto | to[keys[j]] =', 'v() | o[p] =',
        "__lockGlobal('__setconcat', | obj[key] =", "__lockGlobal('__setconcatL', | obj[key] ="],
    'a store into a frame copy __amCopy made': ['__resolveForStringify | pf.out[f.pKey] =', '__resolveForStringify | f.out[i] =', '__resolveForStringify | f.out[key] ='],
    'throws: the value is not iterable': ['__amDrain | ...val', '__amDrain | ...{ [__amIterSym]: make }'],
    'a list of the keys of one object, whose properties were paid for, dropped once it is counted or walked': ['pushFrame | __rsfOkeys(src)',
        '__lenObj | __okeys(r)', "__lockGlobal('__objspread', | __okeys(val)", "__lockGlobal('__objspreadmeter', | __okeys(val)", '__amKeyedSpread | __okeys(x)', '__amPlainIter | __ownNames(x)', '__amPlainIter | __ownSyms(x)', '__amPaidKeys | __okeys(o)', '__amInheritedKeys | __okeys(p)',
        '__amJsonSize | __okeys(v)', '__amForIn | __okeys(p)', 'ownKeys() | __ownNames(o)', 'ownKeys() | __ownSyms(o)'],
};
const EVERY = (1 << select.RULES.length) - 1;
const armed = () => select.deriveHarnessFor(EVERY);

describe('allocation meter harness copies', function () {
    this.timeout(120000);

    it('names every growing allocation the armed harness makes without a charged maker', function () {
        const allowed = Object.values(EXCEPTIONS).flat(), found = growingSites(armed());
        assert.deepStrictEqual(found.filter((site) => !allowed.includes(site)), [], 'use a charged maker of charged_copies.js');
        assert.deepStrictEqual(allowed.filter((site) => !found.includes(site)), [], 'no longer in the harness');
    });

    it('would report a copy made without one', function () {
        const source = armed(), at = 'fr.out = __amCopy(fr.isArr, fr.keys, fr.n);';
        assert.strictEqual(source.split(at).length, 2);
        const allowed = Object.values(EXCEPTIONS).flat();
        const extra = (text) => growingSites(text).filter((site) => !allowed.includes(site));
        assert.deepStrictEqual(extra(source.replace(at, 'fr.out = { __proto__: null };')).map((s) => s.split(' | ')[1]).slice(0, 1), ['{ __proto__: null }']);
        assert.deepStrictEqual(extra(source.replace(at, at + ' var bare = [...fr.keys];')).map((s) => s.split(' | ')[1]), ['...fr.keys']);
        assert.deepStrictEqual(extra(source.replace(at, at + ' other[fr.keys[0]] = 1;')).map((s) => s.split(' | ')[1]), ['other[fr.keys[0]] =']);
    });

    it('charges a copy by its highest index before it makes it', function () {
        const maker = COPY_HELPERS.slice(COPY_HELPERS.indexOf('function __amCopy('), COPY_HELPERS.indexOf('function __amPut('));
        assert.ok(maker.includes('__amIndexSlots(keys)'));
        assert.ok(maker.indexOf('__amAllocGas(') < maker.indexOf('return'));
    });

    it('is strict in full and reads no call property of a native', function () {
        const source = armed();
        assert.ok(source.includes("\n(function() { 'use strict'; "));
        assert.deepStrictEqual(source.split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l) && /\w\.call\((?!__amFnProto)/.test(l)), []);
        assert.ok(!select.harnessSourceFor(EVERY & ~(1 << select.RULES.indexOf(allocationRule))).includes("(function() { 'use strict'; "));
        assert.throws(() => proveStrictPass(strictPass(source)), /strict pass matched nothing/);
    });

    it('charges the gaps of each copy, whichever built-in makes it', async function () {
        const vm = createVM();
        const cost = async (body) => {
            const r = await execute(vm, 'module.exports=function(){' + body + '};',
                { network: 'regtest', blockContext: { height: 0, timestamp: 1900000000, hash: 'copies' } });
            assert.strictEqual(r.error, null, body + ' => ' + r.error);
            return r.gasUsed;
        };
        vm.beginBlock();
        try {
            for (const call of ['JSON.stringify(o)', 'JSON.stringify({p:o,q:{toJSON:function(){return 1}}})', 'Object.getOwnPropertyDescriptors(o)',
                'Object.assign({},o)', '({...o})', 'JSON.parse(t)', 'Object.fromEntries([["900",1],["1900",1]])', 'JSON.stringify({},["900","1900"])']) {
                const sparse = 'var o={900:1,1900:1},t="{\\"900\\":1,\\"1900\\":1}";', near = 'var o={0:1,1:1},t="{\\"0\\":1,\\"1\\":1}";';
                const getter = 'o.__defineGetter__("a",function(){return 1});';
                const wide = await cost(sparse + getter + call + ';'), tight = await cost(near + getter + call.replace(/900/g, '0').replace(/10/g, '1') + ';');
                const literal = await cost(sparse + getter) - await cost(near + getter);
                assert.ok(wide - tight - literal >= ALLOCATION_SLOT_GAS * 1000, call + ' ' + wide + ' ' + tight + ' ' + literal);
            }
        } finally { vm.endBlock(); }
    });
});

describe('allocation meter harness names', function () {
    this.timeout(120000);

    it('gives every helper a name of its own', function () {
        // The parts are joined as text, where a second function of one name replaces the first.
        const twice = (text) => [...text.matchAll(/^    function (\w+)\(/gm)].map((m) => m[1]).filter((name, i, all) => all.indexOf(name) !== i);
        assert.deepStrictEqual(twice(armed()), []);
        assert.deepStrictEqual(twice(armed() + '\n    function __amWork(n) {}\n'), ['__amWork']);
    });
});
