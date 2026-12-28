import { defineConfig } from '@n0safe-labs/pkg-build/config'

/**
 * JS build for the agent service. Runtime keeps running the TypeScript entrypoint
 * (`bun --bun src/main.ts`); this config emits the dist/esm bundle.
 * Declarations are disabled: tsc declaration emit fails on Nest private members,
 * and type-check covers types.
 */
export default defineConfig({
    root: 'src',
    entries: ['main.ts'],
    formats: ['esm'],
    target: 'bun',
    types: false,
})
