import { defineConfig } from '@n0safe-labs/pkg-build/config'

/**
 * JS build for the reconciliation worker app. Runtime keeps running the TypeScript
 * entrypoint (`bun --bun src/main.ts`); this config only emits the dist/esm bundle.
 * Declarations are disabled: tsc declaration emit fails on Nest private
 * members / outside-rootDir shared sources, and type-check covers types.
 */
export default defineConfig({
    root: 'src',
    entries: ['main.ts'],
    formats: ['esm'],
    target: 'bun',
    types: false,
})
