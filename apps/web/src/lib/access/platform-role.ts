'use client'

import type { PlatformRole } from '@deployer/auth'

import { useSession } from '@/lib/auth'

import { useCan } from './permissions'
import { isPlatformRole } from './platform-role.rules'

/**
 * Platform-role HOOKS — the React side of the policy in `platform-role.rules.ts`.
 *
 * ── WHY THIS MODULE EXISTS ─────────────────────────────────────────────────
 * `session?.user.role === 'admin' || session?.user.role === 'superAdmin'` was
 * written out at five call sites (two hooks, the sidebar, the command palette,
 * and the settings nav). Two of those hooks — `useCanManageNetwork` and
 * `useIsPlatformAdmin` — were byte-identical, differing only in their doc
 * comment. That is the same shape of duplication that produced the
 * `admin`/`developer` bug on the service side: a policy restated per call site,
 * where one copy drifts and the others silently disagree.
 *
 * ── CURRENT STATE ──────────────────────────────────────────────────────────
 * The capability gate is `./permissions.ts` (`useCan`). This module keeps only
 * `usePlatformRoleValue` (the role NAME, for labels) and `useIsPlatformAdmin`,
 * which now delegates to `useCan('settings:manage')` so a custom role holding
 * the capability is not denied. `useCanManageNetwork` and `usePlatformRole`
 * were deleted; the audit's `28-permission-gates.md` §6 keeps the exit criterion
 * (`grep` for the two names returns 0 outside this folder).
 *
 * ── WHAT THIS IS NOT ───────────────────────────────────────────────────────
 * It is NOT the authorization boundary. The API enforces the real rule on every
 * call (`requireAuth()`, `requirePlatformRole()`); this only decides whether to
 * render a control. Hiding a button is UX, not security, and treating the two as
 * the same thing is how a permission ends up enforced only in the browser.
 *
 * The rules live in the sibling `.rules.ts`, with no React or auth imports, so
 * they can be unit-tested — importing this file builds a Better Auth client at
 * module load, which a unit test cannot do.
 */

/** The session's platform role, or `null` when there is no session or the value is not a role. */
export function usePlatformRoleValue(): PlatformRole | null {
    const { data: session } = useSession()
    const role = session?.user
        ? (session.user as { role?: unknown }).role
        : undefined
    return isPlatformRole(role) ? role : null
}

/**
 * DEPRECATED — a role name is not access. Ask for the capability the control needs:
 * `useCan('settings:manage')` for platform administration, `useCan('node:operate')` for
 * a node control, `useCan('dns.provider:write')` for a network one. This export stays
 * only so the eight remaining call sites keep compiling while wave 2 replaces them; it
 * delegates to the capability set, so it already answers for a custom role. Not tagged
 * `@deprecated` because that turns every not-yet-migrated page into a lint error.
 *
 * `useCanManageNetwork` and `usePlatformRole` were deleted: both had zero call sites.
 */
export function useIsPlatformAdmin(): boolean {
    return useCan('settings:manage')
}

/** Re-exported so a caller needs one import for both the rules and the hooks. */
export {
    isPlatformAdminRole,
    isPlatformRole,
    isPlatformRoleAtLeast,
    platformRolesByPrivilege,
} from './platform-role.rules'
