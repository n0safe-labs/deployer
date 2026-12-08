import { build } from '@n0safe-labs/pkg-build/config'

/** Build configuration for `@deployer/bff-contracts`. */
export default build({
    root: '.',
    entries: [
        'index.ts',
        'modules/requests.ts',
        'modules/webhooks.ts',
        'modules/secrets-providers.ts',
        'modules/notifications.ts',
        'modules/alerts.ts',
    ],
    formats: ['esm'],
    flat: true,
    target: 'bun',
    minify: true,
    external: ['@orpc/contract', '@orpc/shared', 'zod'],
})
