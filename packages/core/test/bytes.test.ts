import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { getBase58Decoder, getBase58Encoder } from '@solana/kit';
import { base58Decode, base58Encode, cidFromDigest, digestFromCid, equalBytes, isAddress, sha256, toHex } from '../src/bytes.js';
import { parseDagPb } from '../src/dagpb.js';
import { oneBlockFile } from '../src/ipfs.js';
import { cleanText } from '../src/text.js';
import { parseJobInput, InputError } from '../src/check.js';
import { EMPTY_RESULT_CID } from '../src/verdicts.js';

const JOB = '4nfxSNr6NzMs8zHT6NpH5VGm8SednvF1CUPmkPh2CXZC';

describe('base58', () => {
  it('agrees with @solana/kit for random bytes, leading zeros included', () => {
    const enc = getBase58Decoder();
    const dec = getBase58Encoder();
    fc.assert(fc.property(fc.uint8Array({ minLength: 1, maxLength: 64 }), (b) => {
      const s = base58Encode(b);
      expect(s).toBe(enc.decode(b));
      expect(equalBytes(base58Decode(s), new Uint8Array(dec.encode(s)))).toBe(true);
    }));
  });
  it('rejects bad input', () => {
    expect(() => base58Decode('0OIl')).toThrow();
    expect(() => base58Decode('')).toThrow();
    expect(() => base58Decode('1'.repeat(201))).toThrow();
  });
});

describe('addresses and CIDs', () => {
  it('knows a job address', () => {
    expect(isAddress(JOB)).toBe(true);
    expect(isAddress('not an address')).toBe(false);
    expect(isAddress('1'.repeat(33))).toBe(false); // valid base58, wrong length
  });
  it('an all-zero digest is the empty-result CID', () => {
    expect(cidFromDigest(new Uint8Array(32))).toBe(EMPTY_RESULT_CID);
  });
  it('round-trips digests', () => {
    fc.assert(fc.property(fc.uint8Array({ minLength: 32, maxLength: 32 }), (d) => {
      expect(equalBytes(digestFromCid(cidFromDigest(d)), d)).toBe(true);
    }));
    expect(() => cidFromDigest(new Uint8Array(31))).toThrow();
    expect(() => digestFromCid('bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi')).toThrow();
    expect(() => digestFromCid(`Qm${'1'.repeat(44)}`)).toThrow();
  });
  it('sha256 and hex', async () => {
    expect(toHex(await sha256(new TextEncoder().encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('dag-pb', () => {
  it('rebuilds a one-block file that parses back to the same data', () => {
    fc.assert(fc.property(fc.uint8Array({ maxLength: 3000 }), (data) => {
      const node = parseDagPb(oneBlockFile(data));
      expect(node.type).toBe(2);
      expect(node.links).toEqual([]);
      expect(equalBytes(node.data, data)).toBe(true);
    }));
  });
  it('parses links and rejects garbage without hanging', () => {
    const link = Uint8Array.from([0x12, 0x22, 0x0a, 0x20, ...new Uint8Array(32)]);
    expect(parseDagPb(link).links).toHaveLength(1);
    for (const bad of [[0x0a, 0x05, 0x01], [0x0b], [0x08, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], [0x12, 0x02, 0x08, 0x01]]) {
      expect(() => parseDagPb(Uint8Array.from(bad))).toThrow();
    }
    fc.assert(fc.property(fc.uint8Array({ maxLength: 200 }), (b) => {
      try { parseDagPb(b); } catch (e) { expect(e).toBeInstanceOf(Error); }
    }));
  });
});

describe('cleanText', () => {
  it('strips escapes, controls, bidi and invisible characters, and caps length', () => {
    expect(cleanText('\u001b[31mred\u001b[0m')).toBe('red');
    expect(cleanText('a\u0000b\u0007c')).toBe('a b c');
    expect(cleanText('safe\u202etxt.exe')).toBe('safe txt.exe');
    expect(cleanText('zero\u200bwidth')).toBe('zero width');
    expect(cleanText('x'.repeat(500))).toHaveLength(300);
    expect(cleanText({ a: 1 })).toBe('{"a":1}');
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(cleanText(loop)).toBe('[unprintable]');
    expect(cleanText(undefined)).toBe('undefined');
  });
  it('never lets a control character through', () => {
    fc.assert(fc.property(fc.string({ unit: 'binary', maxLength: 400 }), (s) => {
      expect(cleanText(s)).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/);
    }));
  });
});

describe('parseJobInput', () => {
  it('accepts an address, a link, or text with spaces', () => {
    expect(parseJobInput(JOB)).toBe(JOB);
    expect(parseJobInput(`  ${JOB}\n`)).toBe(JOB);
    expect(parseJobInput(`https://explorer.nosana.com/jobs/${JOB}?x=1`)).toBe(JOB);
    expect(parseJobInput(`https://dashboard.nosana.com/jobs/${JOB}`)).toBe(JOB);
  });
  it('refuses nothing, junk and two addresses', () => {
    expect(() => parseJobInput('')).toThrow(InputError);
    expect(() => parseJobInput('hello')).toThrow(InputError);
    expect(() => parseJobInput(`${JOB} 5WFH9wnKuBV7LrwX3b52xPop8zYDQSTczpcGAL9mic6W`)).toThrow(/more than one/);
  });
});
