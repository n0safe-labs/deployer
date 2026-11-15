import { describe, expect, it } from 'vitest'

import { resolveAdminBootstrapDecision } from './admin-bootstrap-policy'

/**
 * The admin decision is security-adjacent: it decides whether this boot CREATES
 * an account. So the assertions are about precedence and about the failure
 * direction — an unrecognised value must not silently mean "yes, create one".
 *
 * Inputs are passed as ARGUMENTS rather than through `process.env`: the resolver
 * is pure, and a spec that mutated the environment would leak between cases and
 * make failures order-dependent.
 */
describe('resolveAdminBootstrapDecision', () => {
    it('honours ADMIN_BOOTSTRAP=true', () => {
        expect(
            resolveAdminBootstrapDecision({ adminBootstrap: 'true' })
        ).toMatchObject({ decision: 'always' })
    })

    it('honours ADMIN_BOOTSTRAP=false', () => {
        expect(
            resolveAdminBootstrapDecision({ adminBootstrap: 'false' })
        ).toMatchObject({ decision: 'never' })
    })

    it('treats an unrecognised value as NEVER, not as the default', () => {
        // A typo in this switch must not create an account nobody asked for.
        expect(
            resolveAdminBootstrapDecision({ adminBootstrap: 'yes please' })
        ).toMatchObject({ decision: 'never' })
    })

    it('defaults to `never` — an unset switch must not create an account', () => {
        const resolved = resolveAdminBootstrapDecision({})

        expect(resolved.decision).toBe('never')
        expect(resolved.reason).toContain('ADMIN_BOOTSTRAP=true')
    })

    it('explains WHY, for the boot log', () => {
        for (const decision of [
            resolveAdminBootstrapDecision({ adminBootstrap: 'true' }),
            resolveAdminBootstrapDecision({ adminBootstrap: 'false' }),
            resolveAdminBootstrapDecision({}),
        ]) {
            expect(decision.reason.length).toBeGreaterThan(10)
        }
    })
})
