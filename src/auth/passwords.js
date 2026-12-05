'use strict';

const { hash, verify, Algorithm } = require('@node-rs/argon2');

// OWASP-recommended Argon2id parameters: 19 MiB memory, time cost 2.
const OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memorySize: 19456,
  timeCost: 2,
  parallelism: 1,
};

/** Hash a plaintext password with Argon2id. Never store the plaintext. */
async function hashPassword(plain) {
  return hash(plain, OPTIONS);
}

/** Verify a plaintext password against a stored Argon2id hash. */
async function verifyPassword(passwordHash, plain) {
  try {
    return await verify(passwordHash, plain);
  } catch {
    // Malformed or foreign-format hash: fail closed.
    return false;
  }
}

module.exports = { hashPassword, verifyPassword };