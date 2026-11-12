/**
 * Deployer's bindings for the org-wide ESLint presets.
 *
 * `@n0safe-labs/config-eslint` knows nothing about a product: the import-order scopes, the
 * app-internal aliases and the design-system component paths are passed in. Everything
 * Deployer-specific lives here, so the org package stays product-agnostic.
 */
export const deployerOptions = {
    /** Deployer's own workspace scope, grouped next to `@n0safe-labs/**`. */
    internalScopes: ['@deployer/**'],
    /** App-internal aliases: `@/` plus the per-service tsconfig aliases. */
    aliasPatterns: [
        '@/**',
        '@identity/**',
        '@project/**',
        '@runtime/**',
        '@fleet/**',
        '@health/**',
    ],
    /** The shared UI package plus the Deployer-owned one (setup wizard). */
    componentImports: [
        '^@n0safe-labs/ui/components/',
        '^@deployer/ui/components/',
    ],
} as const

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Factory = (options?: any) => any

/**
 * Wrap an org preset so `base`, `test` and `all` start from {@link deployerOptions}.
 * A caller's own options win; every other config of the preset is passed through.
 */
export function bindDefaults<
    P extends {
        readonly configs: {
            readonly base: Factory
            readonly test: Factory
            readonly all: Factory
        }
    },
>(preset: P, name: string) {
    const bind = <F extends Factory>(factory: F): F =>
        ((options: Parameters<F>[0] = {}) =>
            factory({ ...deployerOptions, ...options })) as unknown as F

    return {
        meta: { name, version: '0.1.0' },
        configs: {
            ...preset.configs,
            base: bind(preset.configs.base),
            test: bind(preset.configs.test),
            all: bind(preset.configs.all),
        },
    } as const
}
