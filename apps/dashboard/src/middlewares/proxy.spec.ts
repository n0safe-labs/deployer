import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * The archived invariant, kept: Next statically analyses `config.matcher`,
 * so the proxy config must be a literal — never a computed value (the old
 * compileMatchers table produced a 500 when Next could not analyse it).
 * This spec lives under `src/middlewares/` (the owned tree for this stack);
 * it reads `src/proxy.ts` as text — importing it would run the whole stack.
 */
const PROXY_SOURCE = readFileSync(
    new URL('../proxy.ts', import.meta.url),
    'utf8'
)

describe('src/proxy.ts literal matcher invariant', () => {
    it("config.matcher is the literal ['/:path*'] on one line", () => {
        expect(PROXY_SOURCE).toContain("matcher: ['/:path*']")
        const configLine = PROXY_SOURCE.split('\n').find((l) =>
            l.includes('export const config')
        )
        expect(configLine).toBe(
            "export const config = { matcher: ['/:path*'] }"
        )
    })

    it('contains no computed-matcher machinery', () => {
        expect(PROXY_SOURCE).not.toContain('compileMatchers(')
        expect(PROXY_SOURCE).not.toContain('matcherHandler(')
        expect(PROXY_SOURCE).not.toMatch(/matcher\s*:\s*[A-Za-z_]+\s*\(/)
    })

    it('exports no runtime config (Next 16 proxy is Node.js-only; setting it throws)', () => {
        expect(PROXY_SOURCE).not.toMatch(/export const config[\s\S]*?runtime/)
        expect(PROXY_SOURCE).not.toContain("runtime: 'nodejs'")
        expect(PROXY_SOURCE).not.toContain('runtime: "nodejs"')
    })

    it('composes the stack in Legacy → Env → Health → Auth → Headers order', () => {
        const order = [
            'withLegacyRedirectsModule',
            'withEnvModule',
            'withHealthCheckModule',
            'withAuthModule',
            'withHeadersModule',
        ]
        const positions = order.map((name) => PROXY_SOURCE.indexOf(name))
        // indexOf finds the import first; use the stackMiddlewares call site.
        const stackAt = PROXY_SOURCE.indexOf('stackMiddlewares([')
        const callPositions = order.map((name) =>
            PROXY_SOURCE.indexOf(name, stackAt)
        )
        expect(positions.every((p) => p >= 0)).toBe(true)
        expect(callPositions.every((p) => p > stackAt)).toBe(true)
        const sorted = [...callPositions].sort((a, b) => a - b)
        expect(callPositions).toEqual(sorted)
    })
})
