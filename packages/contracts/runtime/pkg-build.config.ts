import { build } from '@n0safe-labs/pkg-build/config'

/** Build configuration for `@deployer/runtime-contracts`. */
export default build({
    root: '.',
    entries: [
        'index.ts',
        'mesh/index.ts',
        'modules/deployment/index.ts',
        'modules/docker/index.ts',
        'modules/requests.ts',
        'modules/webhooks.ts',
        'modules/secrets-providers.ts',
        'modules/kubernetes-clusters.ts',
        'modules/automation.ts',
        'modules/secret-rotation.ts',
        'modules/storage-buckets.ts',
        'modules/storage/index.ts',
    ],
    formats: ['esm'],
    flat: true,
    target: 'bun',
    minify: true,
    external: ['@orpc/contract', '@orpc/shared', 'zod'],
})
