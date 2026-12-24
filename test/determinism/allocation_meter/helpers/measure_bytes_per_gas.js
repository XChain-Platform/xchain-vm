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
 * Measure live plus garbage bytes per gas and write bytes_per_gas.json
 *
 * usage: node measure_bytes_per_gas.js <work dir> [width]   (BPG_FILTER=<regex> limits the rows)
 * Rows run in batches, each row in a fresh VM and isolate, in child processes
 * under --trace-gc-nvp. A row's allocation is the sum of what every collection
 * of its isolate reports as allocated since the one before, plus what the heap
 * gained after the last one, plus external memory: what the heap would hold if
 * no collection had run. Rows already in the work dir's results are skipped,
 * so a stopped run resumes. Every row runs twice: once as validators run it and
 * once with the optimizing compilers off, since optimized code can drop or keep
 * an allocation depending on when it was compiled; the table keeps the worse.
 * Two more passes run with every collection a full one, so what is left after
 * each is what is live; the most ever live is the row's live figure.
 * A run resumes, and a run with every row done only rebuilds the
 * table. A row counts once it has spent a tenth of the gas ceiling, whatever
 * ended it; a shorter row is listed as unmeasured.
 ********************************************************************/
// @ts-nocheck
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const runScript = path.join(__dirname, '..', '..', '..', 'helpers', 'deep_stack', 'run_script.js');
const { MEASURED_SOURCES, BOOT_ROW, syntaxMeasureRows, builtinMeasureRows, builtinOf } = require('./bytes_per_gas_rows.js');

const MIB = 1048576;
const ROOT = path.join(__dirname, '..', '..', '..', '..');
// The second pass names its rows with this suffix.
const PASSES = [{ suffix: '', flags: [] }, { suffix: ' [no-opt]', flags: ['--no-opt', '--no-maglev'] },
    { suffix: ' [live]', live: true, flags: ['--gc-global'] }, { suffix: ' [live no-opt]', live: true, flags: ['--gc-global', '--no-opt', '--no-maglev'] }];
const TRACE = /^\[\d+:(0x[0-9a-f]+)\].*?\bgc=(\w+).*?\btotal_size_before=(\d+).*?\btotal_size_after=(\d+).*?\ballocated=(\d+)/;

// Child: run rows [from, to) of a row file, with markers that split the GC trace by row.
// The engine writes the trace straight to the file, so the markers must go there too: a
// thread's own process.stdout hands them over later, among another row's trace lines.
const mark = (text) => fs.writeSync(1, '\n' + text + '\n');
async function child(file, from, to) {
    const { measure } = require('./sweep_probe.js');
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    // Host garbage first, so the host isolate shows in the trace before any contract isolate exists.
    let junk = [];
    for (let i = 0; i < 400000; i++) junk.push('h' + i + 'x'.repeat(i % 50));
    junk = null;
    mark('HOSTMARK');
    for (let k = from; k < Math.min(rows.length, to); k++) {
        mark('ROW ' + k);
        let r;
        try { r = await measure(rows[k], 'regtest'); } catch (e) { r = { name: rows[k].name, status: 'probe_error ' + String(e.message).slice(0, 80) }; }
        mark('RESULT ' + JSON.stringify(r));
    }
}

function settle(row, result, per, pass) {
    const usedEnd = result.used == null ? 0 : result.used * MIB, ext = result.external == null ? 0 : result.external * MIB;
    const c = [...per.values()].sort((x, y) => y.allocated - x.allocated)[0] || { allocated: 0, after: 0, peak: 0, gcs: 0, high: 0 };
    const allocated = c.allocated + Math.max(0, usedEnd - c.after) + ext;
    return { name: row.name + pass.suffix, node: row.node || null, fn: row.fn || null, status: result.status, gas: result.gas, gcs: c.gcs,
        allocated_bytes: Math.round(allocated), peak_bytes: Math.round(Math.max(c.peak, usedEnd) + ext), live_bytes: Math.round(Math.max(c.high, usedEnd) + ext) };
}

function runBatch(rows, ks, work, out, pass) {
    return new Promise((resolve) => {
        const list = ks.map((k) => rows[k]);
        const file = path.join(work, 'batch' + ks[0] + '_' + PASSES.indexOf(pass) + '.json');
        fs.writeFileSync(file, JSON.stringify(list));
        const proc = spawn(process.execPath, ['--trace-gc-nvp', '--max-old-space-size=448', ...pass.flags, runScript, __filename, '--child', file, '0', String(list.length)],
            { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FC_SEED: '1' } });
        const host = new Set();
        let buf = '', marked = false, cur = -1, per = new Map(), got = 0;
        const line = (l) => {
            if (l === 'HOSTMARK') { marked = true; return; }
            if (l.startsWith('ROW ')) { cur = Number(l.slice(4)); per = new Map(); return; }
            if (l.startsWith('RESULT ')) { fs.appendFileSync(out, JSON.stringify(settle(list[cur], JSON.parse(l.slice(7)), per, pass)) + '\n'); got = cur + 1; return; }
            const m = TRACE.exec(l);
            if (!m) return;
            if (!marked) { host.add(m[1]); return; }
            if (host.has(m[1])) return;
            const e = per.get(m[1]) || { allocated: 0, after: 0, peak: 0, gcs: 0, high: 0 };
            e.allocated += Number(m[5]); e.after = Number(m[4]); e.high = Math.max(e.high, e.after); e.peak = Math.max(e.peak, Number(m[3])); e.gcs++;
            per.set(m[1], e);
        };
        proc.stdout.on('data', (d) => { buf += d; const parts = buf.split('\n'); buf = parts.pop(); parts.forEach(line); });
        proc.stderr.resume();
        const timer = setTimeout(() => proc.kill('SIGTERM'), 900000);
        proc.on('close', (code, signal) => {
            clearTimeout(timer);
            if (buf) line(buf);
            if (got >= ks.length) return resolve([]);
            // The row in flight ended the process: record it and go on with the rest.
            fs.appendFileSync(out, JSON.stringify({ name: list[got].name + pass.suffix, node: list[got].node || null, fn: list[got].fn || null,
                status: 'host_death ' + (signal || code) }) + '\n');
            resolve(ks.slice(got + 1));
        });
    });
}

async function measureAll(work, width) {
    fs.mkdirSync(work, { recursive: true });
    const out = path.join(work, 'results.jsonl');
    const rows = [BOOT_ROW].concat(syntaxMeasureRows(), builtinMeasureRows());
    const done = new Set(fs.existsSync(out) ? fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).name) : []);
    const filter = process.env.BPG_FILTER ? new RegExp(process.env.BPG_FILTER) : null;
    const batches = [];
    for (const pass of PASSES) {
        const todo = rows.map((r, k) => k).filter((k) => !done.has(rows[k].name + pass.suffix) && !(pass.live && rows[k].garbageOnly) &&
            (!filter || rows[k] === BOOT_ROW || filter.test(rows[k].name)));
        for (let k = 0; k < todo.length; k += 80) batches.push([pass, todo.slice(k, k + 80)]);
    }
    await Promise.all(Array.from({ length: width }, async () => {
        while (batches.length) { const [pass, first] = batches.shift(); let ks = first; while (ks.length) ks = await runBatch(rows, ks, work, out, pass); }
    }));
    return fs.readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

// The worst row for each key.
function buildTable(results, gasCeiling, heapLimitMb) {
    // The smaller start-up of the two passes, so no row is credited more than it used.
    const least = (live, field) => Math.min(...results.filter((r) => PASSES.some((p) => !!p.live === live && r.name === BOOT_ROW.name + p.suffix) && r[field]).map((r) => r[field]));
    const boot = { allocated_bytes: least(false, 'allocated_bytes'), live_bytes: least(true, 'live_bytes') };
    if (!Number.isFinite(boot.allocated_bytes) || !Number.isFinite(boot.live_bytes)) throw new Error('no boot measurement');
    const sources = {};
    for (const file of MEASURED_SOURCES) sources[file] = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, file))).digest('hex');
    const table = { heap_limit_mb: heapLimitMb, gas_ceiling: gasCeiling, boot_bytes: boot.allocated_bytes, boot_live_bytes: boot.live_bytes,
        budget_bytes_per_gas: Number(((heapLimitMb * MIB / 2 - boot.allocated_bytes) / gasCeiling).toFixed(2)),
        measured_on: process.platform + ' ' + process.arch + ' node ' + process.version, sources, syntax: {}, builtins: {}, failed: [], unmeasured: [] };
    for (const r of results) {
        const key = r.node ? 'syntax' : (r.fn ? 'builtins' : null);
        // A row that ended on memory or killed its process fails the table whatever its gas.
        if (/^(out_of_memory|host_death)/.test(String(r.status))) { table.failed.push(r.name + ': ' + r.status); continue; }
        if (!key || !(r.gas >= gasCeiling / 10)) {
            if (key) table.unmeasured.push(r.name + ': ' + String(r.status).slice(0, 60));
            continue;
        }
        const pass = PASSES.find((p) => p.suffix && r.name.endsWith(p.suffix)) || PASSES[0];
        const name = r.node || builtinOf(r.name.slice(0, r.name.length - pass.suffix.length));
        const entry = table[key][name] || (table[key][name] = { bytes_per_gas: null, row: null, live_per_gas: null, live_bytes: null, live_row: null });
        const field = pass.live ? 'live_bytes' : 'allocated_bytes';
        const bpg = Number(((r[field] - boot[field]) / r.gas).toFixed(2));
        if (pass.live && !(entry.live_per_gas >= bpg && entry.live_row)) Object.assign(entry, { live_per_gas: bpg, live_bytes: r.live_bytes, live_row: r.name });
        if (!pass.live && !(entry.bytes_per_gas >= bpg && entry.row)) Object.assign(entry, { bytes_per_gas: bpg, row: r.name });
    }
    table.unmeasured.sort();
    table.failed.sort();
    return table;
}

module.exports = { buildTable, measureAll, settle };

if (require.main === module) {
    if (process.argv[2] === '--child') child(process.argv[3], Number(process.argv[4]), Number(process.argv[5]));
    else {
        const { ALLOCATION_HEAP_LIMIT_MB } = require('../../../../src/metering/allocation_costs.js');
        const { DEFAULT_GAS_CEILING } = require('../../../../src/toolkit/simulator.js');
        const work = path.resolve(process.argv[2]);
        measureAll(work, Number(process.argv[3]) || 2).then((results) => {
            const table = buildTable(results, DEFAULT_GAS_CEILING, ALLOCATION_HEAP_LIMIT_MB);
            fs.writeFileSync(path.join(__dirname, '..', 'bytes_per_gas.json'), JSON.stringify(table, null, 1) + '\n');
            process.stdout.write('rows ' + results.length + ', unmeasured ' + table.unmeasured.length + '\n');
        });
    }
}
