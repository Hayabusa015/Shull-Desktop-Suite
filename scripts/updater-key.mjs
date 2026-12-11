#!/usr/bin/env node
/* The File Butler update key, checked without the Tauri CLI (ADR-0020).
 *
 * Tauri signs updates with minisign keys and writes them base64-wrapped:
 *   private key = base64("untrusted comment: rsign encrypted secret key\n" + base64(blob) + "\n")
 *   public key  = base64("untrusted comment: minisign public key: KEYID\n" + base64("Ed" + keyid + pk) + "\n")
 *   signature   = base64(minisign .sig text: "ED" + keyid + sig over BLAKE2b-512(file), trusted comment, global sig)
 *
 * Used by windows.yml so a release can't go out signed with a key that installed copies would reject:
 *   node scripts/updater-key.mjs public-key                 public half of $TAURI_SIGNING_PRIVATE_KEY
 *   node scripts/updater-key.mjs matches-app                 does $TAURI_SIGNING_PRIVATE_KEY match tauri.conf.json?
 *   node scripts/updater-key.mjs verify <file> <sig> <ver>   does <sig> verify <file> for version <ver> with tauri.conf.json's key?
 * The private key is read from the environment only, never from an argument, and is never printed. */
import { createHash, createPrivateKey, createPublicKey, scryptSync, verify as edVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
export const CONF = join(here, '../apps/file-butler/src-tauri/tauri.conf.json');

const unwrap = (b64) => Buffer.from(String(b64).trim(), 'base64').toString('utf8').replace(/\r/g, '');
const blobOf = (text, what) => {
  const line = text.split('\n')[1];
  if (!line) throw new Error(`that isn't a ${what}`);
  return Buffer.from(line.trim(), 'base64');
};

/** libsodium's scrypt parameters for minisign's opslimit/memlimit (crypto_pwhash_scryptsalsa208sha256). */
function scryptParams(opslimit, memlimit) {
  const r = 8;
  if (opslimit < 32768) opslimit = 32768;
  let nLog2 = 1, p;
  if (opslimit < memlimit / 32) {
    p = 1;
    const maxN = opslimit / (r * 4);
    for (; nLog2 < 63; nLog2++) if (2 ** nLog2 > maxN / 2) break;
  } else {
    const maxN = memlimit / (r * 128);
    for (; nLog2 < 63; nLog2++) if (2 ** nLog2 > maxN / 2) break;
    const maxrp = Math.min(Math.floor(opslimit / 4 / 2 ** nLog2), 0x3fffffff);
    p = Math.max(1, Math.floor(maxrp / r));
  }
  return { N: 2 ** nLog2, r, p };
}

const spki = (pk) => createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), pk]), format: 'der', type: 'spki' });

/** The tauri.conf.json `pubkey` value that belongs to a Tauri private key. Throws if the key is
 *  malformed or the password is wrong (the decrypted key must reproduce its own public half). */
export function publicKeyFromPrivate(privateKey, password = '') {
  const text = unwrap(privateKey);
  if (!text.startsWith('untrusted comment: rsign encrypted secret key')) throw new Error("that isn't a Tauri private key (it should start with “untrusted comment: rsign encrypted secret key” once decoded)");
  const blob = blobOf(text, 'Tauri private key');
  if (blob.length !== 158 || blob.subarray(0, 2).toString() !== 'Ed') throw new Error('the private key has an unexpected layout');
  const kdf = blob.subarray(2, 4).toString();
  const salt = blob.subarray(6, 38);
  const ops = Number(blob.readBigUInt64LE(38)), mem = Number(blob.readBigUInt64LE(46));
  const enc = blob.subarray(54); // keynum (8) + secret key (64) + checksum (32), XOR-encrypted
  let plain = enc;
  if (kdf === 'Sc') {
    const { N, r, p } = scryptParams(ops, mem);
    const stream = scryptSync(Buffer.from(password, 'utf8'), salt, enc.length, { N, r, p, maxmem: 256 * N * r * p + 1024 * 1024 });
    plain = Buffer.from(enc.map((b, i) => b ^ stream[i]));
  } else if (kdf !== '\0\0') throw new Error('the private key uses an unknown key derivation');
  const keyid = plain.subarray(0, 8), sk = plain.subarray(8, 72);
  const seed = sk.subarray(0, 32), pk = sk.subarray(32, 64);
  const derived = createPublicKey(createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' }))
    .export({ format: 'der', type: 'spki' }).subarray(12);
  if (!derived.equals(pk)) throw new Error('the private key could not be opened (wrong password, or the key was damaged when copied)');
  const id = Buffer.from(keyid).reverse().toString('hex').toUpperCase();
  const pubBlob = Buffer.concat([Buffer.from('Ed'), keyid, pk]).toString('base64');
  return Buffer.from(`untrusted comment: minisign public key: ${id}\n${pubBlob}\n`).toString('base64');
}

/** Key ID (as minisign prints it) of a tauri.conf.json-style public key. */
export function keyIdOf(publicKey) {
  const blob = blobOf(unwrap(publicKey), 'Tauri public key');
  return Buffer.from(blob.subarray(2, 10)).reverse().toString('hex').toUpperCase();
}

/** Verifies a Tauri update signature the way the updater does (requireSignedVersion on).
 *  Returns { ok: true } or { ok: false, why }. */
export function verifyUpdate({ publicKey, data, signature, version }) {
  const pub = blobOf(unwrap(publicKey), 'Tauri public key');
  if (pub.length !== 42 || pub.subarray(0, 2).toString() !== 'Ed') return { ok: false, why: 'the public key has an unexpected layout' };
  const lines = unwrap(signature).split('\n');
  const sig = Buffer.from((lines[1] ?? '').trim(), 'base64');
  const trusted = (lines[2] ?? '').replace(/^trusted comment: /, '');
  const global = Buffer.from((lines[3] ?? '').trim(), 'base64');
  if (sig.length !== 74 || !(lines[2] ?? '').startsWith('trusted comment: ')) return { ok: false, why: "the signature file isn't a minisign signature" };
  if (!sig.subarray(2, 10).equals(pub.subarray(2, 10))) {
    return { ok: false, why: `the update was signed with key ${Buffer.from(sig.subarray(2, 10)).reverse().toString('hex').toUpperCase()}, but the app trusts key ${keyIdOf(publicKey)}` };
  }
  const key = spki(pub.subarray(10));
  const alg = sig.subarray(0, 2).toString();
  const msg = alg === 'ED' ? createHash('blake2b512').update(data).digest() : alg === 'Ed' ? data : null;
  if (!msg) return { ok: false, why: `unknown signature algorithm ${alg}` };
  if (!edVerify(null, msg, key, sig.subarray(10))) return { ok: false, why: "the signature doesn't match the file" };
  if (!edVerify(null, Buffer.concat([sig.subarray(10), Buffer.from(trusted, 'utf8')]), key, global)) return { ok: false, why: 'the trusted comment was altered' };
  if (version != null) {
    const m = /(?:^|\t)version:([^\t]+)/.exec(trusted);
    if (!m) return { ok: false, why: 'the signature is not bound to a version (requireSignedVersion would refuse it)' };
    if (m[1].trim() !== String(version)) return { ok: false, why: `the signature is bound to version ${m[1].trim()}, not ${version}` };
  }
  return { ok: true };
}

export const appPublicKey = (conf = CONF) => JSON.parse(readFileSync(conf, 'utf8')).plugins.updater.pubkey;

// ---------- command line ----------
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...args] = process.argv.slice(2);
  const fail = (m) => { console.error(m); process.exit(1); };
  const secret = () => process.env.TAURI_SIGNING_PRIVATE_KEY || fail('TAURI_SIGNING_PRIVATE_KEY is not set.');
  try {
    if (cmd === 'public-key') {
      console.log(publicKeyFromPrivate(secret(), process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? ''));
    } else if (cmd === 'matches-app') {
      const pub = publicKeyFromPrivate(secret(), process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '');
      const app = appPublicKey();
      if (pub.trim() === app.trim()) { console.log(`The update key (${keyIdOf(pub)}) matches the key built into File Butler.`); }
      else {
        console.log(`The update key in the repository secret is ${keyIdOf(pub)}; File Butler trusts ${keyIdOf(app)}.`);
        console.log(`Public key to put in apps/file-butler/src-tauri/tauri.conf.json (plugins.updater.pubkey):\n${pub}`);
        process.exit(2);
      }
    } else if (cmd === 'verify') {
      const [file, sigFile, version] = args;
      if (!file || !sigFile || !version) fail('usage: updater-key.mjs verify <file> <file.sig> <version>');
      const r = verifyUpdate({ publicKey: appPublicKey(), data: readFileSync(file), signature: readFileSync(sigFile, 'utf8'), version });
      if (!r.ok) fail(`The update would be refused by File Butler: ${r.why}.`);
      console.log(`Verified: ${file} is signed by key ${keyIdOf(appPublicKey())} for version ${version}.`);
    } else fail('usage: updater-key.mjs public-key | matches-app | verify <file> <file.sig> <version>');
  } catch (e) { fail(String(e.message ?? e)); }
}
