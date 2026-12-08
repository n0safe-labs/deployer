/**
 * Public entry for the secret scanner.
 *
 * The implementation lives in `./scan/` (patterns, scan, build-log port); this
 * one-file facade is what `@deployer/shared/core/modules/secrets/scan` resolves
 * to, because the package wildcard appends `.ts` and does not read directory
 * indexes.
 */
export * from './scan/index'
