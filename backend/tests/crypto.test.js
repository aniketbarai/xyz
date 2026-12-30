import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'crypto-test-session-secret-0123456789abcdef';
process.env.NODE_ENV = 'development';

const {
  encryptSession,
  decryptSession,
  signState,
  verifyState,
  sha256Base64Url,
  randomToken,
  safeEqual,
} = await import('../src/utils/crypto.js');

test('session encryption round-trips', () => {
  const payload = { sid: 'abc123', user: { sub: 'u1', email: 'a@b.c' }, n: 1 };
  const encrypted = encryptSession(payload);
  assert.notEqual(encrypted.includes('a@b.c'), true, 'ciphertext must not contain plaintext');
  const decrypted = decryptSession(encrypted);
  assert.deepEqual(decrypted, payload);
});

test('tampered session ciphertext is rejected', () => {
  const encrypted = encryptSession({ sid: 'abc', user: {}, tokens: {} });
  const [v, iv, tag, data] = encrypted.split('.');
  const flipped = (data[0] === 'A' ? 'B' : 'A') + data.slice(1);
  assert.equal(decryptSession([v, iv, tag, flipped].join('.')), null);
});

test('state signing detects tampering', () => {
  const signed = signState({ n: 'nonce', v: 'verifier', iat: Date.now() });
  const ok = verifyState(signed);
  assert.equal(ok.n, 'nonce');

  const [body, sig] = signed.split('.');
  const forgedSig = sig.slice(0, -2) + (sig.endsWith('aa') ? 'bb' : 'aa');
  assert.equal(verifyState(`${body}.${forgedSig}`), null);
  assert.equal(verifyState('garbage'), null);
  assert.equal(verifyState(''), null);
});

test('pkce challenge is base64url sha256 of verifier', () => {
  assert.equal(sha256Base64Url('abc'), sha256Base64Url('abc'));
  const challenge = sha256Base64Url('verifier-string');
  assert.match(challenge, /^[A-Za-z0-9_-]+$/);
});

test('randomToken and safeEqual behave', () => {
  assert.notEqual(randomToken(16), randomToken(16));
  assert.equal(safeEqual('same', 'same'), true);
  assert.equal(safeEqual('same', 'diff'), false);
  assert.equal(safeEqual('short', 'muchlongerstring'), false);
});
