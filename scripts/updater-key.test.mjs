/* scripts/updater-key.mjs: the release checks in windows.yml rely on these (ADR-0020). Keys made by the
 * real Tauri CLI (scripts/fixtures/updater-test) and the updater fixture the Rust tests use. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { publicKeyFromPrivate, verifyUpdate, keyIdOf, appPublicKey } from './updater-key.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fx = (n) => join(here, 'fixtures/updater-test', n);
const rustFx = (n) => join(here, '../apps/file-butler/src-tauri/tests/fixtures/updater', n);
const PRIV = readFileSync(fx('test-only.key'), 'utf8');
const PUB = readFileSync(fx('test-only.key.pub'), 'utf8');
const DATA = readFileSync(fx('payload.bin'));
const SIG = readFileSync(fx('payload-2.0.0.sig'), 'utf8');
const cli = (args, env = {}) => spawnSync(process.execPath, [join(here, 'updater-key.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: '', ...env } });

test('the public half derived from a Tauri private key is exactly what `tauri signer generate` wrote', () => {
  assert.equal(publicKeyFromPrivate(PRIV).trim(), PUB.trim());
});

test('a damaged key or a wrong password is refused, not silently turned into another key', () => {
  assert.throws(() => publicKeyFromPrivate(PRIV, 'not-the-password'), /could not be opened/);
  assert.throws(() => publicKeyFromPrivate(PUB), /isn't a Tauri private key/);
  const text = Buffer.from(PRIV, 'base64').toString();
  const flipped = text.replace(/\n(.)/, (_, c) => `\n${c === 'A' ? 'B' : 'A'}`);
  assert.throws(() => publicKeyFromPrivate(Buffer.from(flipped).toString('base64')));
});

test('a good signature verifies, bound to its version', () => {
  assert.deepEqual(verifyUpdate({ publicKey: PUB, data: DATA, signature: SIG, version: '2.0.0' }), { ok: true });
});

test('the Rust updater fixture verifies too (same format the real updater checks)', () => {
  const r = verifyUpdate({ publicKey: readFileSync(rustFx('test-key.pub'), 'utf8'), data: readFileSync(rustFx('payload.bin')), signature: readFileSync(rustFx('payload-0.9.0.sig'), 'utf8'), version: '0.9.0' });
  assert.deepEqual(r, { ok: true });
});

test('a tampered file, a different version or a different key is refused, with the reason', () => {
  const bad = Buffer.from(DATA); bad[0] ^= 1;
  assert.match(verifyUpdate({ publicKey: PUB, data: bad, signature: SIG, version: '2.0.0' }).why, /doesn't match the file/);
  assert.match(verifyUpdate({ publicKey: PUB, data: DATA, signature: SIG, version: '2.0.1' }).why, /bound to version 2\.0\.0, not 2\.0\.1/);
  assert.match(verifyUpdate({ publicKey: appPublicKey(), data: DATA, signature: SIG, version: '2.0.0' }).why, /signed with key .* but the app trusts key/);
});

test('the test key is never the key File Butler trusts', () => {
  assert.notEqual(keyIdOf(PUB), keyIdOf(appPublicKey()));
});

test('command line: matches-app reports a mismatch with the public key to commit, and never prints the private key', () => {
  const r = cli(['matches-app'], { TAURI_SIGNING_PRIVATE_KEY: PRIV });
  assert.equal(r.status, 2);
  assert.ok(r.stdout.includes(PUB.trim()));
  assert.ok(!r.stdout.includes(PRIV.trim()) && !r.stderr.includes(PRIV.trim()));
  assert.equal(cli(['matches-app']).status, 1, 'no key set: a plain failure');
});

test('command line: verify fails with the reason when the app would refuse the update', () => {
  const r = cli(['verify', fx('payload.bin'), fx('payload-2.0.0.sig'), '2.0.0']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /would be refused by File Butler: the update was signed with key/);
});
