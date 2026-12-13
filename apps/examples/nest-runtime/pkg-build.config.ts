import { defineConfig } from '@n0safe-labs/pkg-build/config'

/**
 * Type/declaration build for the example-nest-runtime app.
 *
 * The runtime image runs the TypeScript entrypoint from the pruned workspace
 * (`bun --bun src/main.ts`), exactly like every other app in this repository.
 * This config exists so declaration generation has one explicit entry and does
 * not scan Nest config files.
 */
export default defineConfig({
    root: 'src',
    entries: ['main.ts'],
    formats: false,
    target: 'bun',
})
