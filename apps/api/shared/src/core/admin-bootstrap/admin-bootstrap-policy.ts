/**
 * The default-admin bootstrap decision for a boot.
 *
 * The only input is `ADMIN_BOOTSTRAP`:
 *
 *   true  → ensure the default admin on every ready boot
 *   false → never (wizard / CLI only)
 *   auto  → never; an already-set-up node creates no account unless asked
 *
 * The deprecated `ENABLE_DEV_BOOTSTRAP` / `ENABLE_SEEDING` aliases were removed:
 * they were a second spelling of the same switch, and the canonical value is
 * persisted by the setup flow, not read from a shell.
 */

export type AdminBootstrapDecision = 'always' | 'when_empty' | 'never'

/**
 * Resolve whether this boot should ensure the default admin.
 *
 * Pure: every input arrives as an argument, so the decision can be asserted
 * without mutating `process.env` (and a spec cannot leak state between cases).
 */
export function resolveAdminBootstrapDecision(env: {
    adminBootstrap?: string
}): { decision: AdminBootstrapDecision; reason: string } {
    const explicit = env.adminBootstrap?.trim().toLowerCase()
    if (explicit === 'true') {
        return { decision: 'always', reason: 'ADMIN_BOOTSTRAP=true (explicit)' }
    }
    if (explicit === 'false') {
        return { decision: 'never', reason: 'ADMIN_BOOTSTRAP=false (explicit)' }
    }
    if (explicit !== undefined && explicit !== '' && explicit !== 'auto') {
        // A typo in a security-adjacent switch must not create accounts.
        return {
            decision: 'never',
            reason: `ADMIN_BOOTSTRAP="${explicit}" is invalid — treated as never`,
        }
    }
    return {
        decision: 'never',
        reason: 'default — no admin bootstrap requested (set ADMIN_BOOTSTRAP=true to enable)',
    }
}

/** Convenience: resolve straight from `process.env`. */
export function adminBootstrapDecisionFromProcessEnv(): {
    decision: AdminBootstrapDecision
    reason: string
} {
    return resolveAdminBootstrapDecision({
        adminBootstrap: process.env.ADMIN_BOOTSTRAP,
    })
}
