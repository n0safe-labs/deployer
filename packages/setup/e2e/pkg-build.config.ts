import { build } from '@n0safe-labs/pkg-build/config'

export default build({
    root: '.',
    entries: ['src/index.ts'],
    formats: ['esm'],
    flat: true,
    target: 'bun',
    minify: true,
    external: ['zod'],
})
