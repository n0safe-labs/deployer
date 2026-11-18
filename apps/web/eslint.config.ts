import nextjsConfig from '@deployer/config-eslint/nextjs'
import { defineConfig } from '@n0safe-labs/config-eslint'

export default defineConfig([
    {
        extends: [nextjsConfig.configs.base()],
        files: ['src/**/*.{ts,tsx,js,jsx}'],
        ignores: [
            // Ignore node_modules and external packages for type-checking
            '**/node_modules/**',
            '**/.next/**',
            // Vendored third-party map component (MapLibre wrapper): kept close to
            // upstream so it can be re-synced; its lint noise is not ours to fix.
            'src/components/ui/map.tsx',
            // Ignore auto-generated declarative-routing files
            'src/routes/index.ts',
            'src/routes/openapi.ts',
        ],
        rules: {
            // Disable this rule to prevent stack overflow on complex recursive types
            '@typescript-eslint/no-unnecessary-type-parameters': 'off',
        },
    },
    {
        // Design-system gate (proposal 30, C2/C3): no raw palette, no arbitrary
        // px, no import from the deleted `@/components/ui` fork.
        //
        // Severity is `warn` until the design-system delete list lands (P1/P2):
        // ~270 call sites still spell these by hand today, so `error` here would
        // turn the shared `bun check` red on unrelated branches. Flip to `error`
        // in the same PR that deletes the forks — then the gate enforces rather
        // than reports.
        files: ['src/**/*.tsx'],
        ignores: [
            // Logs and terminals are the one surface whose identity is a literal
            // dark ground; they get `--terminal-*` instead of palette steps.
            'src/**/logs/**',
            'src/**/logs-tab/**',
            'src/**/terminal/**',
            'src/**/terminal-tab.tsx',
            'src/lib/logging/**',
        ],
        rules: {
            'no-restricted-syntax': [
                'warn',
                {
                    selector:
                        'Literal[value=/(text|bg|border|ring|from|to)-(red|amber|emerald|sky|violet|rose|green|blue|slate|zinc)-[0-9]{2,3}/]',
                    message:
                        'Raw palette class. Use a token: bg-card, text-muted-foreground, text-status-live, or a semantic role (bg-success-bg). A new colour needs a globals.css token first.',
                },
                {
                    selector: 'Literal[value=/\\[[0-9.]+px\\]/]',
                    message:
                        'Arbitrary px value. Use the type scale (text-page-title / text-section-title / text-body / text-small / text-label) or a spacing step.',
                },
                {
                    selector:
                        'ImportDeclaration[source.value=/^@\\/components\\/ui(\\/|$)/]',
                    message:
                        '`@/components/ui` is a deleted fork. Import primitives from `@n0safe-labs/ui/components/shadcn/*` and product primitives from `@/components/dashboard`.',
                },
                {
                    selector:
                        'ImportExpression[source.value=/^@\\/components\\/ui(\\/|$)/]',
                    message:
                        '`@/components/ui` is a deleted fork. Import primitives from `@n0safe-labs/ui/components/shadcn/*`.',
                },
            ],
        },
    },
    {
        // TanStack Virtual returns ref-backed accessors and the React Compiler
        // explicitly skips it as an incompatible library, so `react-hooks/refs`
        // reports phantom render-time ref reads for the windowed table shell.
        files: [
            'src/components/data-table/DataTableShell.tsx',
            'src/components/data-table/use-table-window.ts',
        ],
        rules: {
            'react-hooks/refs': 'off',
        },
    },
    {
        extends: [nextjsConfig.configs.test()],
        files: [
            '**/__tests__/**/*.{ts,tsx,js,jsx}',
            '**/*.test.{ts,tsx,js,jsx}',
            '**/*.spec.{ts,tsx,js,jsx}',
        ],
    },
])
