/*********************************************************************
 *
 * Copyright (c) 2025-2026 Dankest, LLC
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 **********************************************************************
 * Pure, deterministic validation for native-chain payment addresses.
 * The conformance table is shared with the indexer's SEND validator tests.
 ********************************************************************/

'use strict';

const crypto = require('crypto');

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
const BECH32_CONST = 1;
const BECH32M_CONST = 0x2bc830a3;

function frozenNetwork(p2pkh, p2sh, hrp) {
    return Object.freeze({ p2pkh, p2sh, hrp });
}

const ADDRESS_PARAMS = Object.freeze({
    BTC: Object.freeze({
        mainnet: frozenNetwork(0x00, 0x05, 'bc'),
        testnet: frozenNetwork(0x6f, 0xc4, 'tb'),
        regtest: frozenNetwork(0x6f, 0xc4, 'bcrt'),
    }),
    LTC: Object.freeze({
        mainnet: frozenNetwork(0x30, 0x32, 'ltc'),
        testnet: frozenNetwork(0x6f, 0xc4, 'tltc'),
        regtest: frozenNetwork(0x6f, 0xc4, 'rltc'),
    }),
    DOGE: Object.freeze({
        mainnet: frozenNetwork(0x1e, 0x16, null),
        testnet: frozenNetwork(0x71, 0xc4, null),
        regtest: frozenNetwork(0x6f, 0xc4, null),
    }),
});

function vector(coin, network, valid, invalid) {
    return Object.freeze({
        coin,
        network,
        valid: Object.freeze(valid),
        invalid: Object.freeze(invalid),
    });
}

// One shared conformance table covers every supported coin and network. Named
// cases keep P2SH, witness v0, bech32m and checksum failures from disappearing
// behind an array that still happens to be non-empty.
const PAYABLE_ADDRESS_VECTORS = Object.freeze([
    vector('BTC', 'mainnet', {
        p2pkh: '16Jswqk47s9PUcyCc88MMVwzgvHPvtEpf',
        p2sh: '31sdgSAvf93fs7wNXJur8LMq8u8HPf9qrp',
        witnessV0: 'bc1qqyqszqgpqyqszqgpqyqszqgpqyqszqgpyfl4f3',
        witnessV1: 'bc1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsvk87xn',
    }, {
        corruptedChecksum: '16Jswqk47s9PUcyCc88MMVwzgvHPvtEpg',
        corruptedWitnessChecksum: 'bc1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsvk87xp',
        wrongNetwork: 'mfcGAzvis9JQAb6avB6WBGiGrgWzLxuGaC',
        contract: 'C:BTC:9',
    }),
    vector('BTC', 'testnet', {
        p2pkh: 'mfcGAzvis9JQAb6avB6WBGiGrgWzLxuGaC',
        p2sh: '2MsRqkB6xGbZ24uZvCSXikHM6MFLT9cMmMq',
        witnessV0: 'tb1qqyqszqgpqyqszqgpqyqszqgpqyqszqgpw0yxjz',
        witnessV1: 'tb1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsm733uu',
    }, {
        corruptedChecksum: 'mfcGAzvis9JQAb6avB6WBGiGrgWzLxuGaD',
        corruptedWitnessChecksum: 'tb1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsm733uv',
        wrongNetwork: '16Jswqk47s9PUcyCc88MMVwzgvHPvtEpf',
        contract: 'C:BTC:9',
    }),
    vector('BTC', 'regtest', {
        p2pkh: 'mfcGAzvis9JQAb6avB6WBGiGrgWzLxuGaC',
        p2sh: '2MsRqkB6xGbZ24uZvCSXikHM6MFLT9cMmMq',
        witnessV0: 'bcrt1qqyqszqgpqyqszqgpqyqszqgpqyqszqgpvxat9t',
        witnessV1: 'bcrt1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsk8mhfx',
    }, {
        corruptedChecksum: 'mfcGAzvis9JQAb6avB6WBGiGrgWzLxuGaD',
        corruptedWitnessChecksum: 'bcrt1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsk8mhfy',
        wrongNetwork: '16Jswqk47s9PUcyCc88MMVwzgvHPvtEpf',
        contract: 'C:BTC:9',
    }),
    vector('LTC', 'mainnet', {
        p2pkh: 'LKKG9A9a8n7CeHK8Nk7RdNZiCuHZW2U789',
        p2sh: 'M85mzKatcFu6fdDGdBuBwycETbijJW1fbT',
        witnessV0: 'ltc1qqyqszqgpqyqszqgpqyqszqgpqyqszqgpq4933p',
        witnessV1: 'ltc1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvps0jfwuk',
    }, {
        corruptedChecksum: 'LKKG9A9a8n7CeHK8Nk7RdNZiCuHZW2U78A',
        corruptedWitnessChecksum: 'ltc1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvps0jfwum',
        wrongNetwork: '16Jswqk47s9PUcyCc88MMVwzgvHPvtEpf',
        contract: 'C:LTC:9',
    }),
    vector('LTC', 'testnet', {
        p2pkh: 'mfcGAzvis9JQAb6avB6WBGiGrgWzLxuGaC',
        p2sh: '2MsRqkB6xGbZ24uZvCSXikHM6MFLT9cMmMq',
        witnessV0: 'tltc1qqyqszqgpqyqszqgpqyqszqgpqyqszqgph8xczt',
        witnessV1: 'tltc1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsyadsrr',
    }, {
        corruptedChecksum: 'mfcGAzvis9JQAb6avB6WBGiGrgWzLxuGaD',
        corruptedWitnessChecksum: 'tltc1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsyadsrq',
        wrongNetwork: 'LKKG9A9a8n7CeHK8Nk7RdNZiCuHZW2U789',
        contract: 'C:LTC:9',
    }),
    vector('LTC', 'regtest', {
        p2pkh: 'mfcGAzvis9JQAb6avB6WBGiGrgWzLxuGaC',
        p2sh: '2MsRqkB6xGbZ24uZvCSXikHM6MFLT9cMmMq',
        witnessV0: 'rltc1qqyqszqgpqyqszqgpqyqszqgpqyqszqgpjt8zj4',
        witnessV1: 'rltc1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvps7y3gxt',
    }, {
        corruptedChecksum: 'mfcGAzvis9JQAb6avB6WBGiGrgWzLxuGaD',
        corruptedWitnessChecksum: 'rltc1pqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvpsxqcrqvps7y3gxu',
        wrongNetwork: 'LKKG9A9a8n7CeHK8Nk7RdNZiCuHZW2U789',
        contract: 'C:LTC:9',
    }),
    vector('DOGE', 'mainnet', {
        p2pkh: 'D5EQRCnPMXmRvUoZwC7gu7fYspean3PQ9a',
        p2sh: '9rctRHEpjCvZmVJqwSaGNTzCqUWKS9MmYB',
    }, {
        corruptedChecksum: 'D5EQRCnPMXmRvUoZwC7gu7fYspean3PQ9b',
        wrongNetwork: 'nUHU9DXJHWE9oTNky1m99XFr7h2snReVPP',
        unsupportedWitness: 'bc1qqyqszqgpqyqszqgpqyqszqgpqyqszqgpyfl4f3',
        contract: 'C:DOGE:9',
    }),
    vector('DOGE', 'testnet', {
        p2pkh: 'nUHU9DXJHWE9oTNky1m99XFr7h2snReVPP',
        p2sh: '2MsRqkB6xGbZ24uZvCSXikHM6MFLT9cMmMq',
    }, {
        corruptedChecksum: 'nUHU9DXJHWE9oTNky1m99XFr7h2snReVPQ',
        wrongNetwork: 'D5EQRCnPMXmRvUoZwC7gu7fYspean3PQ9a',
        unsupportedWitness: 'tb1qqyqszqgpqyqszqgpqyqszqgpqyqszqgpw0yxjz',
        contract: 'C:DOGE:9',
    }),
    vector('DOGE', 'regtest', {
        p2pkh: 'mfcGAzvis9JQAb6avB6WBGiGrgWzLxuGaC',
        p2sh: '2MsRqkB6xGbZ24uZvCSXikHM6MFLT9cMmMq',
    }, {
        corruptedChecksum: 'mfcGAzvis9JQAb6avB6WBGiGrgWzLxuGaD',
        wrongNetwork: 'D5EQRCnPMXmRvUoZwC7gu7fYspean3PQ9a',
        unsupportedWitness: 'bcrt1qqyqszqgpqyqszqgpqyqszqgpqyqszqgpvxat9t',
        contract: 'C:DOGE:9',
    }),
]);

function base58CheckDecode(str) {
    if (str.length < 26 || str.length > 48) return false;
    let num = 0n;
    for (const char of str) {
        const value = BASE58_ALPHABET.indexOf(char);
        if (value === -1) return false;
        num = num * 58n + BigInt(value);
    }
    let hex = num.toString(16);
    if (hex.length % 2) hex = '0' + hex;
    let bytes = num === 0n ? Buffer.alloc(0) : Buffer.from(hex, 'hex');
    let leading = 0;
    while (leading < str.length && str[leading] === '1') leading++;
    bytes = Buffer.concat([Buffer.alloc(leading), bytes]);
    if (bytes.length < 5) return false;
    const payload = bytes.subarray(0, bytes.length - 4);
    const checksum = bytes.subarray(bytes.length - 4);
    const first = crypto.createHash('sha256').update(payload).digest();
    const hash = crypto.createHash('sha256').update(first).digest();
    return hash.subarray(0, 4).equals(checksum) ? payload : false;
}

function bech32Polymod(hrp, data) {
    const values = [];
    for (let i = 0; i < hrp.length; i++) values.push(hrp.charCodeAt(i) >> 5);
    values.push(0);
    for (let i = 0; i < hrp.length; i++) values.push(hrp.charCodeAt(i) & 31);
    values.push(...data);
    let chk = 1;
    for (const value of values) {
        const top = chk >> 25;
        chk = ((chk & 0x1ffffff) << 5) ^ value;
        for (let i = 0; i < 5; i++) if ((top >> i) & 1) chk ^= BECH32_GEN[i];
    }
    return chk;
}

function bech32Decode(address) {
    if (address !== address.toLowerCase() && address !== address.toUpperCase()) return false;
    const str = address.toLowerCase();
    if (str.length < 8 || str.length > 90) return false;
    const pos = str.lastIndexOf('1');
    if (pos < 1 || pos + 7 > str.length) return false;
    const hrp = str.substring(0, pos);
    const data = [];
    for (const char of str.substring(pos + 1)) {
        const value = BECH32_CHARSET.indexOf(char);
        if (value === -1) return false;
        data.push(value);
    }
    const version = data[0];
    if (version > 16 || bech32Polymod(hrp, data) !== (version === 0 ? BECH32_CONST : BECH32M_CONST)) return false;
    let bits = 0;
    let acc = 0;
    const program = [];
    for (const value of data.slice(1, data.length - 6)) {
        acc = (acc << 5) | value;
        bits += 5;
        while (bits >= 8) {
            bits -= 8;
            program.push((acc >> bits) & 0xff);
        }
    }
    if (bits >= 5 || ((acc << (8 - bits)) & 0xff)) return false;
    if (program.length < 2 || program.length > 40) return false;
    if (version === 0 && program.length !== 20 && program.length !== 32) return false;
    return { hrp, version, program };
}

function isPayableAddress(address, coin, network) {
    if (address === null || address === undefined || address === '') return false;
    const networks = ADDRESS_PARAMS[coin];
    const params = networks && networks[network];
    if (!params) return false;
    const str = String(address);
    if (params.hrp && str.toLowerCase().startsWith(params.hrp + '1')) {
        const decoded = bech32Decode(str);
        return Boolean(decoded && decoded.hrp === params.hrp);
    }
    const payload = base58CheckDecode(str);
    return Boolean(payload && payload.length === 21 &&
        (payload[0] === params.p2pkh || payload[0] === params.p2sh));
}

module.exports = { ADDRESS_PARAMS, PAYABLE_ADDRESS_VECTORS, isPayableAddress };
