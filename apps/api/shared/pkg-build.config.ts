import { defineConfig } from '@n0safe-labs/pkg-build/config'

/**
 * JS build for the shared package: every source file under src is an entry
 * (mirrors the package's subpath exports). Declarations are disabled: tsc
 * declaration emit fails on Nest private members / outside-rootDir shared
 * sources, and type-check covers types.
 */
export default defineConfig({
    root: 'src',
    formats: ['esm'],
    target: 'bun',
    types: false,
})
