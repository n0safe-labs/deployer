# @deployer/shared-utils

The platform's canonical primitives, in one place, with zero runtime
dependencies. Every module is also an explicit subpath, so a browser-safe
caller never pulls `node:crypto` in through the barrel:

- `@deployer/shared-utils/canonical-json` — `canonicalJson(value)`
- `@deployer/shared-utils/hash` — `sha256HexAsync(value)` (WebCrypto, isomorphic)
- `@deployer/shared-utils/hash-node` — `sha256Hex(value)` (sync `node:crypto`)
- `@deployer/shared-utils/strings` — `trimTrailingSlash(value)`

## Canonical JSON

`canonicalJson` is the one byte form a value takes when it is signed or
hashed. Its rules are locked by golden vectors in `src/canonical-json.spec.ts`:

- Object keys sorted by UTF-16 code unit (default `.sort()`), compact
  separators, arrays order-preserving.
- `undefined` object properties are dropped; `undefined` and holes in
  arrays encode as `null`; a top-level `undefined` throws `TypeError`.
- Numbers are formatted by `JSON.stringify` (so `0.1 + 0.2` encodes as
  `0.30000000000000004`, `1e21` as `1e+21`), `-0` normalizes to `0`.
  Non-finite numbers throw.
- Circular structures throw (`TypeError`); a shared reference that is not
  an ancestor (a DAG) encodes twice — ancestors are tracked and removed
  on the way back up, so there is no false cycle.
- Bigints, functions and symbols throw `TypeError` anywhere they appear.
- Non-plain objects (`Date`, `Map`, `Set`, class instances) throw
  `TypeError`; `toJSON` is never honoured. Null-prototype objects are
  plain and encode normally.
- Strings encode via `JSON.stringify`, including lone surrogates.

## Hashing

`sha256HexAsync` (WebCrypto) and `sha256Hex` (`node:crypto`) accept
`string | Uint8Array` and return lowercase hex. They agree byte-for-byte
(parity is pinned in `src/hash-node.spec.ts`); the split exists so the
async path carries no Node builtin.

## Strings

`trimTrailingSlash` strips **all** trailing slashes: `'/'` → `''`,
`'http://e.com//'` → `'http://e.com'`, `'http://'` → `'http:'`.

## Semantic divergences unified here

This package replaces several local copies that had drifted apart. Two
divergences were deliberate, and consumers migrated to this package take
the canonical behaviour:

1. **Capabilities float formatting.** `@deployer/capabilities` formatted
   non-integer numbers via `toPrecision(15)` re-rounding
   (`0.30000000000000004` → `0.3`). The canonical form is plain
   `JSON.stringify`, matching `@deployer/release`'s signing bytes.
   Capabilities hashes computed over floats therefore change value.
2. **Env single-slash trim.** `@deployer/env` removed at most one
   trailing slash (`'http://example.com//'` kept one). The canonical
   form strips all of them, matching the SDK and relay copies.

The API-side copies under `apps/api/**` are **not** migrated by this
package's introduction; they remain local definitions to be integrated
by the primary session. Until then their behaviour is whatever each
copy does today.
