/**
 * Guards the invariant that motivated this app's own nuqs adapter.
 *
 * `NuqsProvider.tsx` replaces `nuqs/adapters/next/app` because the stock adapter reads the
 * pathname inside the hook that builds the adapter context value. That read happens while
 * the root layout renders, so it sits above every route boundary, and with Cache Components
 * enabled Next.js reports `CLIENT_HOOK_DYNAMIC` once for each dynamic-param route during
 * prerender — while the build still succeeds.
 *
 * The fix is only correct while BOTH of these hold:
 *
 *  1. The adapter module never reads the pathname hook.
 *  2. The adapter is the one mounted in `Providers`, around the theme tree.
 *
 * A future edit that reaches for the pathname read (or reverts the import to the stock
 * adapter) would silently reintroduce those diagnostics, because the build still succeeds
 * while logging them. These assertions make that failure loud at unit-test speed instead of
 * during a full production build.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const ADAPTER = join(import.meta.dirname, 'NuqsProvider.tsx')
const PROVIDERS = join(
    import.meta.dirname,
    '..',
    '..',
    'components',
    'providers',
    'providers.tsx'
)

function read(path: string): string {
    return readFileSync(path, 'utf-8')
}

/** Strip comments so the doc block explaining the avoided read does not trip the assertion. */
function codeOnly(src: string): string {
    return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

describe('nuqs adapter — no root-layout URL-data reads', () => {
    it('does not read the pathname hook', () => {
        expect(codeOnly(read(ADAPTER))).not.toContain('usePathname')
    })

    it('keeps the search-params read (the one that preserves prerender behaviour)', () => {
        const code = codeOnly(read(ADAPTER))
        expect(code).toContain('useSearchParams')
        expect(code).toContain('useOptimistic')
    })

    it('is built on the nuqs custom adapter API, not the stock Next adapter', () => {
        const code = codeOnly(read(ADAPTER))
        expect(code).toContain("from 'nuqs/adapters/custom'")
        expect(code).toContain('unstable_createAdapterProvider')
        expect(code).not.toContain("from 'nuqs/adapters/next/app'")
    })

    it('is the adapter mounted by Providers, outermost around the theme tree', () => {
        const src = read(PROVIDERS)
        expect(src).toContain("from '@/lib/url-state/NuqsProvider'")
        expect(src).toContain('<NuqsProvider>')
        expect(src.indexOf('<NuqsProvider>')).toBeLessThan(
            src.indexOf('<ThemeProvider')
        )
        expect(src).not.toContain("from 'nuqs/adapters/next/app'")
    })
})
