import { build } from '@n0safe-labs/pkg-build/config'

/** Build configuration for `@deployer/bff-contracts`. */
export default build({
    root: '.',
    entries: [
        'index.ts',
        'modules/requests/requests.ts',
        'modules/webhooks/webhooks.ts',
        'modules/secrets/secrets-providers.ts',
        'modules/notifications/notifications.ts',
        'modules/alerts/alerts.ts',
    ],
    formats: ['esm'],
    flat: true,
    target: 'bun',
    minify: true,
    external: ['@orpc/contract', '@orpc/shared', 'zod'],
})
