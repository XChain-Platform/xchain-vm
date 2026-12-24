// Standalone script: run "return 1" once under whatever limit the caller set on this
// process, and print how it ended. With the argument "armed", run each of ARMED_RUNS under
// the allocation meter in both execution modes instead.
// @ts-nocheck
const { makeVM, BASE } = require('../../process_executor.test/support/executor_setup.js');

const ARMED_RUNS = {
    one: 'module.exports = function(){ return 1; };',
    keep: 'module.exports = function(){ var K = globalThis.K = []; for (var i = 0; i < 100; i++) K[i] = new Array(2000).fill(i); return K.length; };',
    busy: 'module.exports = function(){ var m = new Set(); for (var i = 0; i < 250; i++) m.add(i); for (;;) m.forEach(isNaN); };',
};
const ARMED = { network: 'regtest', blockContext: { height: 5, timestamp: 1900000000, hash: 'host' } };

const print = (run) => run.then(
    (r) => '@@ ' + (r.success ? 'ok ' + r.returnValue : r.error),
    (e) => '@@ ' + (e.code === 'EXECUTOR_UNAVAILABLE' ? 'host fault' : e.message)
).then((line) => console.log(line));

async function main(armed) {
    const runs = armed ? ARMED_RUNS : { one: ARMED_RUNS.one };
    for (const mode of armed ? ['subprocess', 'in-process'] : ['subprocess']) {
        const vm = makeVM(mode);
        for (const code of Object.values(runs)) await print(vm.execute({ ...BASE, ...(armed ? ARMED : {}), code }));
        await vm.shutdown();
    }
    process.exit(0);
}

module.exports = { ARMED_RUNS };
if (require.main === module) main(process.argv[2] === 'armed');
