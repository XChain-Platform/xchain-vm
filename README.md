<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright © 2025-2026 Dankest, LLC -->

# XChain Platform Virtual Machine (VM)

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.4-blue" alt="Version">
  <img src="https://img.shields.io/badge/tests-4%2C145%2B%20passing-brightgreen" alt="Tests">
  <img src="https://img.shields.io/badge/node-%3E%3D22-green" alt="Node">
  <img src="https://img.shields.io/badge/license-AGPL--3.0--or--later-blue" alt="License">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/coverage-unit%20%7C%20integration%20%7C%20e2e%20%7C%20smoke%20%7C%20boundary%20%7C%20security%20%7C%20fuzz%20%7C%20chaos%20%7C%20mutation%20%7C%20regression%20%7C%20performance%20%7C%20determinism-brightgreen" alt="Coverage">
</p>

Deterministic smart contract execution engine for the XChain Platform. Runs JavaScript contracts in sandboxed V8 isolates with AST-based gas metering, ensuring identical results across all indexer nodes. Plugs into the XChain Indexer as the runtime for DEPLOY and EXECUTE actions.

## Features

- **Sandboxed V8 isolates**: contracts run in isolated-vm with no access to the host process, filesystem, or network
- **Deterministic execution**: all non-deterministic APIs (Date, Math.random, setTimeout, etc.) stripped; same input always produces same output
- **AST-based gas metering**: acorn parses contract code and injects `__gas()` calls at control flow points; no V8 modifications required
- **19 emittable actions**: contracts can emit SEND, DESTROY, ISSUE, MINT, ORDER, DISPENSER, DIVIDEND, AIRDROP, CALLBACK, FILE, LIST, COINPAY, SWEEP, LINK, BROADCAST, MESSAGE, VOTE, EXECUTE (cross-contract call: deferred, caller-funded gasLimit, max depth 4, no return value), and XCALL (cross-chain call via `emit.crossExecute`: federation-relayed to a contract on another chain, outcome delivered to a callback method)
- **Cross-chain contract calls**: `emit.crossExecute(...)` emits an XCALL for federation relay to a target chain; the receiving contract must list the method in its exported `crossCallable` array; outcomes arrive asynchronously via a named callback method; `crossChain.getCallResult(callId)` reads the terminal result
- **External attestation**: `xchain.attestation.request(...)` namespace lets contracts emit `ATTEST` v0 (request) against a registered provider (`http_get`, `llm`) with a deterministic `request_id`; the hub federation reaches PBFT quorum off-chain and submits `ATTEST` v1 (response) to invoke the contract's callback. Payload cap: 8192 bytes.
- **Deterministic math**: `xchain.math.*` wraps mathjs bignumber with string I/O; no floating-point; native `Math.sqrt/pow/log/log2/log10` rejected at deploy time
- **Contract state management**: key-value state with dirty tracking, key count limits, and value size limits
- **Deploy-time validation**: syntax checking via V8 + acorn, reserved identifier detection, banned Math/literal/async/generator/WebAssembly/rest-pattern/`with` checks, plus nesting-depth, unsupported-syntax and invalid-type rejects (the deploy-blocking set is `CONSENSUS_RULES` in `src/lint-core/constants.js`), float usage warnings
- **Contract caches**: metered text is reused between calls, and V8 compiled data within a block. Under the allocation meter, native depth or metered size rule the text is kept within `limits.maxCacheBytes` (96 MB) and contracts are compiled from source on every call
- **Resource limits**: configurable memory (MB), gas ceiling, emission cap, state key cap, value size cap
- **Consensus wall-clock bound**: one execution's wall-clock budget is a protocol constant (`CONSENSUS_MAX_WALL_MS`), not a per-node setting; see below
- **Multi-method contracts**: contracts export a function (single entry) or an object with named methods
- **Contract identity (`meta`)**: beside `abi`, `permissions`, `maxTakeBps` and `crossCallable`, a contract exports `meta: { name, description, version }`. `readManifest` evaluates it once at deploy and reports it (`metaType`, `metaJson`, `metaError`, `metaOversize`); under the `CONTRACT_META_REQUIRED` flag day the indexer REJECTS a `DEPLOY` whose contract has no valid `meta.name` (1..64 bytes) and `meta.description` (1..512 bytes), `version` being optional (1..32 bytes). A single-function contract attaches it as a property (`contract.meta = { ... }`). The name is a label; the derived `C:<CHAIN>:<index>` address remains the identity

## Documentation

Full VM architecture and protocol details are available in the [xchain-documentation](https://github.com/XChain-Platform/xchain-documentation) repository:

| Document | Description |
|---|---|
| [Smart Contracts](https://github.com/XChain-Platform/xchain-documentation/blob/master/concepts/smart-contracts.md) | VM architecture, contract model, bounded execution, use cases |
| [Block Hashes](https://github.com/XChain-Platform/xchain-documentation/blob/master/concepts/block-hashes.md) | Ledger, actions, and contract hashes: how contract state is verified |
| [Ledger](https://github.com/XChain-Platform/xchain-documentation/blob/master/concepts/ledger.md) | Double-entry ledger: how contract derived addresses participate |
| [DEPLOY](https://github.com/XChain-Platform/xchain-documentation/blob/master/protocol/actions/deploy.md) | DEPLOY action spec: code encoding, api_version, gas costs |
| [EXECUTE](https://github.com/XChain-Platform/xchain-documentation/blob/master/protocol/actions/execute.md) | EXECUTE action spec: method calls, params, gas metering |
| [DEPOSIT](https://github.com/XChain-Platform/xchain-documentation/blob/master/protocol/actions/deposit.md) | DEPOSIT action spec: transferring tokens into contract custody |
| [WITHDRAW](https://github.com/XChain-Platform/xchain-documentation/blob/master/protocol/actions/withdraw.md) | WITHDRAW action spec: owner-initiated withdrawal from contract |
| [Indexer Database](https://github.com/XChain-Platform/xchain-documentation/blob/master/components/indexer/database.md) | Schema reference: contracts, contract_state, executions, emissions tables |
| [Fee Schedule](https://github.com/XChain-Platform/xchain-documentation/blob/master/components/indexer/configuration.md) | Unified gas schedule: VM gas costs, GAS_PRICE, fee conversion |

## Quick Start

```bash
git clone https://github.com/XChain-Platform/xchain-vm.git
cd xchain-vm
npm install
```

### Prerequisites

`isolated-vm` ships prebuilt bindings for supported Node 22 platforms. If a
prebuilt binding is unavailable, install the native C++ build dependencies:

```bash
# Ubuntu/Debian
sudo apt-get install -y build-essential python3 libnghttp2-dev libicu-dev libbrotli-dev libc-ares-dev

# macOS (Xcode command-line tools)
xcode-select --install
```

If `npm install` fails to compile `isolated-vm`, rebuild after installing dependencies:

```bash
npm rebuild isolated-vm
```

### Basic Usage

```javascript
const XChainVM = require('xchain-vm');

const vm = new XChainVM({
    gasSchedule: {
        VM_COMPUTATION: 1,
        VM_STATE_READ: 100,
        VM_STATE_WRITE: 200,
        VM_STATE_DELETE: 100,
        VM_ORACLE_READ: 100,
        VM_CROSSCHAIN_READ: 100,
        VM_ATTEST_REQUEST: 5000,
        VM_EMISSION: 500,
        VM_XCALL_REQUEST: 1000,
        VM_XCALL_CALLBACK: 1000
    },
    gasCeiling: 1000000,
    limits: {
        maxCpuTimeMs: 30000,
        maxMemory: 8, // MB; replaced by a fixed 512 where the allocation meter is active
        maxEmissions: 50,
        maxStateKeys: 10000,
        maxStateValueSize: 65536,
        maxCodeSize: 65536
    }
});

const result = await vm.execute({
    code: `module.exports = {
        increment: function(xchain) {
            var count = xchain.state.get('counter') || '0';
            count = xchain.math.add(count, '1');
            xchain.state.set('counter', count);
            return count;
        }
    };`,
    state: { counter: '5' },
    method: 'increment',
    params: [],
    caller: 'source_address',
    contractAddress: 'C:BTC:100',
    // Gas-metering activations are keyed on block TIME with no network term, so a
    // timestamp below the 2.0.0 flag-day (1786060800) meters under the
    // pre-activation rule set and under-reports what a live chain charges.
    blockContext: { height: 500, timestamp: 1786060800, hash: 'blockhash' }
});

// result = {
//     success: true,
//     error: null,
//     gasUsed: 302,
//     returnValue: '"6"',
//     stateChanges: [{ key: 'counter', value: '6' }],
//     stateDeletes: [],
//     emittedActions: [],
//     logs: []
// }
```

### Consensus wall-clock bound (`maxCpuTimeMs` does not bind a chain execution)

Gas is the deterministic meter, but gas does not bound wall time: native shapes
exist whose wall-time-per-gas is far above what the schedule assumes, and for
those the wall-clock net is what ends the execution. That net used to be the
per-node `limits.maxCpuTimeMs`, so two validators configured differently
returned different statuses **and** different `gasUsed` for the same execution
(both consensus-visible: `gasUsed` drives the fee debit and the per-block
contract checkpoint). A config file could fork the fleet.

At/after the coordinated flag-day an execution therefore runs against
`CONSENSUS_MAX_WALL_MS` (30000 ms, `src/consensus-wall-clock.js`) on every node,
whatever `limits.maxCpuTimeMs` says. Exceeding it is unchanged and
deterministic: status `timeout: wall-clock safety net triggered`, `gasUsed`
clamped to the execution's gas ceiling, no state changes, no emissions.

```js
const { CONSENSUS_MAX_WALL_MS, isConsensusWallClockActive } = require('xchain-vm');
isConsensusWallClockActive('regtest', 0);          // true  (pre-launch nets: genesis)
isConsensusWallClockActive('mainnet', blockTime);  // true at/after the flag-day
```

`limits.maxCpuTimeMs` keeps its meaning only for **ungated** work: blocks below
the flag-day (so historical blocks replay byte-identically) and non-consensus
callers such as benches, fuzzing and the toolkit simulator. Tightening the
constant is a consensus tightening: it needs its own future flag-day,
re-goldened determinism baselines, and an atomic fleet deploy.

Where the allocation meter is active, natives pay for the work they do, so gas
ends every known program in under 3 seconds of x86-64 time. The clock there is
120 seconds (`HOST_FAULT_WALL_MS`) and only a host that has stopped working
reaches it: `execute()` rejects with a `HostFaultError`, and no result is stored.

### Per-element charges for native built-ins (`PER_ELEMENT_METER_ACTIVATION`)

Some native built-ins do work per element while the legacy schedule charged
them a constant per call, so their wall time per gas grew with the input. From
the `PER_ELEMENT_METER_ACTIVATION` block time on each network (regtest from
genesis; testnet from block time 1792303200; mainnet unarmed until a
coordinated release arms it),
the harness charges them per element. One gas unit is one `VM_COMPUTATION`.

| Built-in | Legacy charge | Charge once armed |
|---|---|---|
| `Iterator.prototype` `map`, `filter`, `flatMap`, `reduce`, `forEach`, `some`, `every`, `find` | none per element when the callback is native (a contract callback pays its own function-entry gas) | 1 per callback invocation, whatever the callback |
| Values yielded by an iterator helper (`map`, `filter`, `take`, `drop`, `flatMap`), including inside `for...of` | none | 1 per value yielded, per helper stage |
| `Set.prototype` `union`, `intersection`, `difference`, `symmetricDifference`, `isSubsetOf`, `isSupersetOf`, `isDisjointFrom` with a plain `Set` argument | size of receiver + size of argument | unchanged |
| The same methods with any other set-like argument | size of receiver + the argument's self-reported `size` | size of receiver + the larger of the self-reported `size` and the number of keys the argument's `keys()` iterator yields |
| `String.raw` | result length | number of raw segments + result length |
| Object spread `{...o}` and object rest `{a, ...r} = o` | number of copied keys, only above 256 keys | number of copied keys from the first key |

The set-like argument is read once, in spec order (`size`, `has`, `keys`), and
its `has` and `keys` run with the argument as `this`, so results, read order
and errors match the bare built-in. The one visible difference from the legacy
pre-activation testnet charge is that it read a set-like argument's `size` a
second time; the armed path does not.

### String receiver charges (`STRING_RECEIVER_METER_ACTIVATION`)

Generic calls to metered `String.prototype` methods historically read the
receiver object's own `length` property when computing gas, even though the
native method performs its work on `String(receiver)`. A receiver could
therefore report a short or absent `length` while coercing to a long string.

From the `STRING_RECEIVER_METER_ACTIVATION` block time on each network
(regtest and mainnet from genesis; testnet from block time 1792454400),
`repeat`, `concat`,
`replace`, `replaceAll`, and the string methods installed through
`__meterLen` charge against `String(receiver).length`. Array methods installed
through the shared helper retain their element-count charge. The activation
map and `isStringReceiverMeterActive` resolver are exported from `xchain-vm`.

### Observable native input charges (`OBSERVABLE_NATIVE_INPUT_METER_ACTIVATION`)

Native Array, String, collection, iterator, and TypedArray operations must work
from the same stable value that their gas charge uses. When this gate is armed,
a `length` or `size` resolves the way the native reads it: TypedArray methods
and typed copy sources charge their internal length, generic methods read the
property and run only the built-in TypedArray, Set and Map getters, and any
other accessor fails closed before native work, as does a `Symbol.iterator`
accessor on a copy source. Where contract code runs inside the native (an
iterator, a species constructor, a spreadable or element getter), any result
beyond the precharge is charged when the native returns. String receivers and
numeric count arguments are converted once, and sparse scans charge before
they start. `join` and `flat` charge a receiver that is not an Array (an
`arguments` object, a typed array or another array-like) for its length before
the native walk, on top of the result charge; an Array keeps the width and
result charges it pays when the gate is off.

The activation is live from genesis on mainnet, arms on testnet at its own
instant, and runs from genesis on regtest. The sealed activation map and
`isObservableNativeInputMeterActive` resolver are exported from `xchain-vm`.

### Parse argument charges (`PARSE_ARGUMENT_METER_ACTIVATION`)

The string receiver and observable native input meters charge `parseInt` and
`parseFloat` (and their `Number` aliases) a flat 100,000 gas per call. When this
gate is armed beside either meter, a parse instead charges a base of 100 gas,
and an argument that is not a string is converted once and charged its
converted length at one gas per character; a string argument already pays its
length in the global wrapper. The converted string is what the native parses,
so results, coercion order and errors match the bare built-in, and a
`toString` that answers differently on a second call cannot widen the parse.

The activation is live from genesis on mainnet, arms on testnet at its own
instant, and runs from genesis on regtest. The sealed activation map and
`isParseArgumentMeterActive` resolver are exported from `xchain-vm`.

### Float typed-array strip (`FLOAT_SURFACE_STRIP_ACTIVATION`)

The bytes of a NaN produced by float arithmetic differ between amd64 and arm64,
and a typed-array view over the same buffer reads them. When this gate is armed,
`Float16Array`, `Float32Array`, `Float64Array` and the `DataView` float getters
and setters are removed from the contract isolate, so no contract can read float
bits.

The activation is live from genesis on mainnet, arms on testnet at its own
instant, and runs from genesis on regtest. The sealed activation map and
`isFloatSurfaceStripActive` resolver are exported from `xchain-vm`.

### Global string conversion charges (`TOSTRING_SIZE_METER_ACTIVATION`)

The global URI codecs, legacy `escape` and `unescape`, and numeric parsers can
coerce an object to a long string while the legacy harness charges only a
primitive string argument. The toString size meter charges the length of the
coerced string before those native functions run.

The rule is active from genesis on regtest and from block time 1792454400 on
testnet. Mainnet uses the `9999999999` unarmed sentinel until a coordinated
release assigns a live block time. `TOSTRING_SIZE_METER_GATE_BLOCK_TIME`, the sealed
`TOSTRING_SIZE_METER_ACTIVATION` map, `toStringSizeMeterGateTime`, and
`isToStringSizeMeterActive` are exported from `xchain-vm`. Unknown networks
resolve like mainnet and therefore remain unarmed.

### Numeric conversion charges (`TONUMBER_SIZE_METER_ACTIVATION`)

JavaScript numeric coercion can scan a long string inside a native operator or
built-in while paying only the flat call-site charge. The ToNumber size meter
converts object operands once, charges the resulting string length, and passes
that primitive to numeric operators, compound assignments, updates, `Number`,
global `isNaN` and `isFinite`, and the deterministic `Math` subset. Conversion
order, prefix and postfix results, member reads and writes, and comparison hints
remain unchanged. Harness code charges the same way wherever it converts a value
a contract controls: the allocation charge input, array-like lengths read by
`Function.prototype.apply`, the list lengths the template and spread helpers loop
over, and result lengths read after a type check. A network
arms it only at or after the observable native input, string receiver,
per-element and ToString size meters, whose stable length reads it relies on.

The activation is on from genesis on mainnet and regtest, and on testnet from
block time 1796644800. The sealed `TONUMBER_SIZE_METER_ACTIVATION` map and
`isToNumberSizeMeterActive` resolver are exported from `xchain-vm`; unknown
networks remain unarmed.

## Developer Toolkit (`xchain-foundry`)

A local on-ramp for authoring XChain contracts: write, lint, gas-profile, and
unit-test a contract with millisecond feedback and no regtest stack. Ships as
two bins plus a library at `require('xchain-vm/toolkit')`.

```bash
# Scaffold a project (contract + simulator test + README); add --ts for TypeScript
npx create-xchain-contract my-token
npx create-xchain-contract my-token --ts

# Static determinism gate + gas estimate (runs on ANY OS/CPU; no isolated-vm)
xchain-foundry lint contracts/my-token.js

# Deploy + run a method in the in-memory simulator (Node 22)
xchain-foundry simulate contracts/my-token.js --constructor 5 --method increment --params 3
# The default network is regtest, which runs gates no live chain runs yet; match mainnet gas
xchain-foundry simulate contracts/my-token.js --constructor 5 --method increment --params 3 --network mainnet

# AI-assisted authoring (Tier 3): print a ready-to-use prompt, no network call or key
xchain-foundry describe "an escrow that releases on a signed delivery attestation"
xchain-foundry from-solidity MyContract.sol

# Close the loop: run a model's reply through the deploy gate, printing a repair
# prompt on failure (use `-` for stdin)
xchain-foundry validate model-response.txt
```

Programmatic use:

```js
const { ContractSimulator, runGate } = require('xchain-vm/toolkit');

runGate(source);                        // { ok, errors, advisories, warnings, gas }
// errors also carry rule 'contract-meta': a contract with no valid meta.name /
// meta.description is deploy-blocking, reported with the chain's own verdict
// string ("invalid: CONTRACT_MANIFEST (meta required)"). A meta the static walk
// cannot read (computed, spread, non-literal) is an advisory, not a block.

const sim = new ContractSimulator({ coin: 'BTC', defaultCaller: 'alice' });
// Seed read-only ledger/oracle state. A node preloads balances for the caller and
// the contract's own address only, so seed those two; any other address reads null on chain.
sim.setBalance('alice', 'GOLD', '1000');
sim.setAttestationResponse('req-1', '{"ok":true}');  // and the async read surfaces
const { contractIndex } = await sim.deploy(source, { constructorParams: ['5'] });
const res = await sim.call(contractIndex, 'increment', ['3'], {
    // Per-call deposits since this source's prior execution of this contract in the transaction.
    transactionPayment: { XCP: '110' }
}); // state persists across calls; the payment context does not

// A controller-bound guard runs in the mode the indexer runs it: isGuard on
// (attestation.request / emit.crossExecute throw) at the 200000 guard ceiling.
const verdict = await sim.callGuard(contractIndex, { actionType: 'SEND', from: 'alice', tick: 'GOLD' });
await sim.close();
```

The `lint` gate (banned-API / float / async / syntax checks, source and metered
size caps, the allocation meter's closed syntax table, the `contract-meta`
identity rule, + gas estimate) is pure JS and runs anywhere. Its warnings also
name every BigInt and float typed-array or DataView surface that the sandbox
strips when the corresponding network gate is active.
It is stricter than a single deploy on purpose: it applies every consensus rule at
full strength, including one whose activation is scheduled (banned-rest) or not
yet armed, because the chain re-lints stored code at every execution and a
contract that deploys under a not-yet-active rule stops executing once it
activates. The exact deploy verdict for one network and block is the simulator's
`deployGate`.
`runGate` enforces contract identity: a contract exporting no valid
`meta: { name, description, version }` fails the gate with the same string the
chain writes, so a nameless contract is caught before a fee is paid rather than
at the deploy verdict. `create-xchain-contract` scaffolds `meta` as the first key
of the contract, and the `describe` / `from-solidity` authoring prompts ask for a
name and a one-line description up front and repair a reply that omits them. The simulator executes contracts, so it needs
an isolated-vm binding for the current platform and Node 22. See the
`src/toolkit/` modules for details.

## Scripts

| Command | Description |
|---|---|
| `npm test` | Unit tests (2,004 tests, 30s timeout) |
| `npm run test:toolkit` | Developer-toolkit tests (gate/scaffold/transpile run anywhere; simulator requires a Node 22 isolated-vm binding) (269 tests) |
| `npm run test:integration` | Integration tests (237 tests) |
| `npm run test:security` | Security tests (933 tests) |
| `npm run test:boundary` | Boundary condition tests (125 tests) |
| `npm run test:determinism` | Determinism tests (253 tests) |
| `npm run test:performance` | Performance benchmarks-as-tests (5 tests) |
| `npm run test:all` | Every `*.test.js` under `test/` (4,145+ tests) |
| `npm run test:e2e` | E2E tests only (78 tests) |
| `npm run smoke` | Smoke tests (20 tests, < 5s) |
| `npm run test:fuzz` | Fuzz / property-based tests (104 tests) |
| `npm run test:chaos` | Chaos engineering tests (103 tests) |
| `npm run test:regression:smoke` | P0 regression (11 tests, < 50ms) |
| `npm run test:regression:core` | P0+P1 regression (45 tests, < 200ms) |
| `npm run test:regression:full` | P0-P3 + gate/pin regression (162 tests, < 1s) |
| `npm run test:regression:nightly` | Regression + E2E + fuzz + chaos phase 1 (362 tests) |
| `npm run test:regression:release` | All tests + mutation testing (4,145 tests) |
| `npm run mutation` | Mutation testing (Stryker, full suite) |
| `npm run bench:quick` | Pipeline + gateway benchmarks |
| `npm run bench:full` | All benchmarks except soak |
| `npm run bench:snapshot-send` | Times snapshot delivery through a live worker, inline per execution against once per block; needs the Node 22 isolated-vm binding |

## Test Suite

### Unit Tests (669)

| Category | Tests | Description |
|---|---|---|
| Metering | 69 | AST injection points, edge cases (arrow bodies, directive prologue, nested ternary, optional chaining, deep binary expressions) |
| Gas | 23 | Ceiling enforcement, boundary conditions, cumulative charges, negative/float/non-number rejection |
| Math | 48 | Precision (0.1+0.2=0.3), large numbers, comparisons, division by zero, string I/O, input length limits |
| State | 38 | CRUD, delete-then-set cycles, key/value/key-size limits, NaN/Infinity rejection, UTF-8 handling, insertion order |
| Collector | 16 | Emission cap, log truncation (byte-aware), param copy isolation, multi-byte truncation |
| Compilation | 2 | Metering benchmark, worst-case 64KB contract compilation time |
| Sandbox | 37 | 18 blocked globals, constructor escapes, prototype chain, eval/Function, Math freeze, xchain freeze |
| Gateway | 39 | State ops, emit queuing, math, revert/require, logging, method routing, oracle stubs |
| Gateway-Emit | 67 | All 19 emit types, required field validation, gas charging, params copy/rejection |
| Validator | 15 | Action allowlist, unknown action rejection, params type validation |
| Syntax | 44 | Valid/invalid code, ES2020 support, `__gas` rejection, float warnings, edge cases |
| Errors | 18 | ContractRevertError, GasExhaustedError construction and instanceof checks |
| Isolate | 14 | Isolate creation, compilation, disposal, cached data |
| Newer coverage (~20 files added since this table was last authored) | 239 | Contract-language-version guards, execution-mode dispatch, gateway `.d.ts` parity + guard-mode, cross-contract `emit.execute` / cross-chain `emit.crossExecute` call-path derivation, lint CLI/generator/hardening/parity/shared-rules, metered compilation cache, protocol constants, capability-manifest reading, read-only accessors, xcall bounds parity, limits backfill, dependency-advisory scan, mutation-report scripting, error-classification corroboration, consensus-runtime gating. Row total is exact (669 minus the 13 rows above); the file-to-topic grouping is a best-effort summary and **needs operator review**, not a verified per-row breakdown |

### E2E Tests (64)

| Category | Tests | Description |
|---|---|---|
| Deploy & Execute | 8 | Contract lifecycle, invalid syntax rejection, code size limits |
| Deposit & Withdraw | 5 | Token custody transfers, balance tracking |
| Error Handling | 6 | Revert recovery, gas exhaustion, runtime errors |
| State Persistence | 6 | Cross-execution state, multi-contract isolation |
| Security | 9 | Sandbox enforcement in full pipeline |
| Resource Limits | 9 | Gas, OOM, timeout, emission/state floods |
| Determinism | 3 | 10-run consistency, block replay |
| Complex Workflows | 7 | AMM swap, vesting, multi-action, sequential counter |
| Gas Fees | 5 | Fee accounting, gas charging on failure |
| Oracle & Cross-chain | 6 | Oracle price reads, cross-chain attestation |

### Integration Tests (164)

Full-pipeline coverage promoted out of the old embedded "Index (Integration)" unit category into its own `test/integration/` suite: result structure, atomicity, return values, method routing, error classification, context, and all 19 emit types.

### Security Tests (201)

Sandbox escape vectors, error spoofing, gas-bypass attempts, prototype pollution, math abuse, and information-leakage probes, now in a dedicated `test/security/` suite (grown well past the RISK-01 through RISK-15 set the table used to enumerate; see the suite for the current catalog).

### Boundary Tests (115)

Gas ceiling, timeout, memory, code size, state management, emissions, logs, return values, math, metering, sandbox, gateway, emit-field, and compound-interaction edge cases in `test/boundary/`.

### Smoke Tests (10)

VM instantiation, sandbox creation, basic execution, method dispatch, gateway, math, syntax, and revert, unchanged from the original set.

### Determinism Tests (79)

Cross-run and cross-process determinism guarantees in `test/determinism/`: golden-hash fixtures, consensus-parameter and consensus-runtime gates, cross-repo call-id byte-matching, cache/subprocess/stack-depth/timeout-fee determinism, plus a `known-red` probe subset (`npm run test:known-red`) that intentionally documents non-determinism failure modes rather than passing.

### Performance Tests (5)

Latency/throughput assertions in `test/performance/` (`npm run test:performance`), distinct from the `bench/` scenario scripts below.

### Toolkit Tests (141)

`xchain-foundry` / `create-xchain-contract` developer-toolkit coverage: gate, scaffold, and TypeScript-strip logic run on any OS; simulator-backed cases need an isolated-vm binding for the current platform and Node 22.

### Regression Tests (128 via `test:regression:full`; +31 determinism-tagged tests live alongside them in `test/regression/` but run under `test:determinism`)

| Tier | Tests | Target Time | Scope |
|---|---|---|---|
| P0 Smoke | 11 | < 50ms | VM boot, sandbox, basic execution, emit, revert |
| P1 Security | 20 | < 200ms | Blocked globals, escape vectors, gas bypass, atomicity, determinism |
| P2 Functional | 41 | < 300ms | Metering injection, state ops, all 19 emit types, math, validation |
| P3 Integration | 24 | < 350ms | Resource limits, full pipeline, cache, E2E lifecycle, state isolation |
| Gate / pin regressions | 32 | < 1s | `binary-alloc-gate`, `compilation-cache-live`, `math-golden`, `metering-eval-order-gate`, `slash-token-delimiter-gate`, `state-key-nul-gate`, `state-key-type-gate`: single-issue pinned regressions, one file each |

### Fuzz Tests (57)

Property-based and adversarial input testing: code mutation, argument injection, emission payloads, state operations, math properties, sandbox escapes, determinism verification, resource exhaustion.

### Chaos Engineering Tests (76)

3-phase resilience testing: Phase 1 (critical failures), Phase 2 (load and concurrency), Phase 3 (parser divergence and precision boundaries).

### Mutation Tests

Stryker with Mocha runner plus custom VM-specific operators. Mutant/module counts come from a live Stryker run, not a static scan, so they are **not re-verified here**; treat the previously published "1,136 mutants across 13 modules" as unverified pending a fresh `npm run mutation` pass.

### **Total: 1,653+ tests**

Static `it()`/`test()` occurrence count across every file under `test/` (all categories above, including toolkit and the determinism-tagged files inside `test/regression/`). This is a source-line count, not a suite-run count: property-based fuzz cases and looped fixtures can execute more assertions per matched line than this number shows, so treat it as a floor, not an exact total.

### Test Contracts

Fixture contracts in `test/contracts/` cover real-world and adversarial scenarios:

| Contract | Purpose |
|---|---|
| `simple_send.js` | Reads state, emits one SEND |
| `state_counter.js` | Increments a counter, tests state read/write cycle |
| `amm_swap.js` | Constant-product AMM with xchain.math, emits SENDs |
| `vesting.js` | Time-based release using block height |
| `multi_method.js` | Object export with multiple named methods |
| `infinite_loop.js` | Must hit gas limit |
| `memory_bomb.js` | Must hit memory limit |
| `sandbox_escape.js` | All known escape techniques, must all fail |
| `emit_flood.js` | 51 emits, must fail at 51st |
| `state_flood.js` | 10,001 keys, must fail at limit |
| `bad_math.js` | Native 0.1+0.2 vs xchain.math |
| `compile_bomb.js` | Deeply nested expressions for compilation benchmark |
| `oracle_read.js` | Oracle stub API (returns null until Track B) |

## Architecture

```
Contract Source Code
    |
  acorn (parse AST)
    |
  metering.js (inject __gas() calls at control flow points)
    |
  astring (regenerate source from modified AST)
    |
  isolated-vm (V8 isolate)
    |-- sandbox.js (strip non-deterministic globals)
    |-- gateway.js (inject xchain object via ivm.Reference callbacks)
    |-- gas.js (__gas -> chargeComputation on host side)
    +-- script.runSync() (execute with the CONSENSUS wall-clock budget)
    |
  Collect results
    |-- state.js -> stateChanges, stateDeletes
    |-- collector.js -> emittedActions, logs
    +-- gas.js -> gasUsed
    |
  Return to indexer (execute/index.js)
```

## Module Structure

```
xchain-vm/
|-- package.json
|-- src/
|   |-- index.js          (XChainVM class, main entry point)
|   |-- isolate.js        (V8 isolate management: create, compile, dispose)
|   |-- gateway.js        (builds the xchain gateway object)
|   |-- gateway-emit.js   (emit API: 19 action types, incl. cross-contract emit.execute and cross-chain emit.crossExecute)
|   |-- gas.js            (gas tracking and ceiling enforcement)
|   |-- sandbox.js        (strips non-deterministic APIs)
|   |-- metering.js       (AST-based gas injection)
|   |-- validator.js      (validates emitted actions)
|   |-- syntax.js         (deploy-time validation + float warnings)
|   |-- math.js           (deterministic math, wraps mathjs bignumber)
|   |-- state.js          (contract state management)
|   |-- collector.js      (emission and log collection)
|   +-- errors.js         (ContractRevertError, GasExhaustedError)
|-- test/
|   |-- *.test.js         (36 unit test files, 669 tests)
|   |-- contracts/        (13 test fixture contracts)
|   |-- integration/      (164 tests: full pipeline, all 19 emit types)
|   |-- security/         (201 tests: sandbox escapes, gas bypass, info leakage)
|   |-- boundary/         (115 tests: gas/timeout/memory/code-size/state edges)
|   |-- smoke/            (10 tests)
|   |-- determinism/      (79 tests, incl. a known-red probe subset)
|   |-- performance/      (5 tests, distinct from bench/ below)
|   |-- toolkit/          (141 tests: xchain-foundry gate/scaffold/simulate)
|   |-- e2e/              (10 E2E test files, 64 tests + helpers + contracts)
|   |-- fuzz/             (9 fuzz test files, 57 tests + harness + generators)
|   |-- chaos/            (3-phase chaos tests, 76 tests + helpers + contracts)
|   |-- regression/       (4-tier + gate/pin regression suite, 159 tests + helpers)
|   +-- mutation/         (stryker-xchain-vm-mutator/: custom mutation testing operators)
+-- bench/                (6 benchmark scenarios + harness + contracts)
```

## Integration

The VM integrates with the XChain Indexer at `xchain-indexer/src/actions/execute/index.js`. The indexer instantiates a single `XChainVM` instance at startup and calls `vm.execute()` for each EXECUTE action and `vm.validateSyntax()` for each DEPLOY action.

```javascript
// In xchain-indexer/src/actions/index.js
const XChainVM = require('xchain-vm');
this.vm = new XChainVM({
    gasSchedule: this.config['GAS_SCHEDULE'],
    gasCeiling: 1000000,
    limits: { ... }
});
```

Per-block lifecycle, including compilation caching and the subprocess executor's
pinned cross-chain snapshot:
```javascript
this.actions.vm.beginBlock();   // before processing block transactions
// ... process transactions ...
this.actions.vm.endBlock();     // after processing block transactions
```

## Dependencies

| Package | Purpose |
|---|---|
| `isolated-vm` | V8 isolate sandbox (native C++ module) |
| `mathjs` | Deterministic bignumber arithmetic |
| `acorn` | JavaScript parser for AST-based gas injection |
| `acorn-walk` | AST walker for gas injection and float detection |
| `astring` | AST-to-source code generator |

---

**Copyright &copy; 2025-2026 Dankest, LLC**

**Based on XChain Platform by Dankest, LLC &ndash; https://dankest.llc**

Licensed under the **GNU Affero General Public License v3.0** (AGPL-3.0-or-later)
with a commercial license available for proprietary use.

You may use, modify, and distribute this material under the terms of the License.
See [LICENSE](./LICENSE.md) and [NOTICE](./NOTICE.md) for full terms.
See the [licensing overview](https://docs.xchain.io/legal/LICENSING.html).
