/**
 * @deployer/shared-utils — the platform's canonical primitives, in one place:
 * canonical JSON encoding, SHA-256 (sync Node and async WebCrypto), and
 * trailing-slash trimming.
 *
 * Prefer the explicit subpaths (`@deployer/shared-utils/canonical-json`,
 * `/hash`, `/hash-node`, `/strings`) so a browser-safe caller never pulls
 * `node:crypto` in through the barrel.
 */
export { canonicalJson } from './canonical-json'
export { sha256HexAsync } from './hash'
export { sha256Hex } from './hash-node'
export { trimTrailingSlash } from './strings'
