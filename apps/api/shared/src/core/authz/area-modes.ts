import { permissionAreaOf } from '@deployer/auth/permissions'
import type { AuthzMode } from '@deployer/nest-effect/authz'

/**
 * Per-area enforcement flags (`AUTHZ-020`, `SEC-083`).
 *
 * The rollout flips one AREA at a time: `authz.mode.user = enforce` while `authz.mode.project` is still `shadow`. The
 * key is the permission's resource prefix, so it needs no second list to drift.
 *
 * Two rules make a flip safe:
 * - `off` is not a per-area value. An area either decides and logs (`shadow`) or refuses (`enforce`), so a rollback can
 *   never silently unprotect a route.
 * - The kill switch clamps every area to `shadow`. It is the rollback an operator needs at 3 a.m.; the gate keeps
 *   running and logging instead of disappearing.
 */
export const AUTHZ_MODE_PREFIX = 'authz.mode.'
export const AUTHZ_KILL_SWITCH_KEY = 'authz.killSwitch'

export type AuthzAreaModes = Readonly<Record<string, AuthzMode>>

export type AuthzSettingsRow = {
    readonly key: string
    readonly value: string | null
}

/** Only `shadow` and `enforce` are settings values: `off` remains the app-default, never a per-area choice. */
export function parseAuthzModeValue(
    raw: string | null | undefined
): AuthzMode | null {
    const value = raw?.trim().toLowerCase()
    if (value === 'shadow' || value === 'enforce') return value
    return null
}

/** `authz.mode.<area>` rows -> the area map. Unknown values are ignored (logged by the reader), never guessed. */
export function parseAuthzModeRows(
    rows: readonly AuthzSettingsRow[]
): AuthzAreaModes {
    const modes: Record<string, AuthzMode> = {}
    for (const row of rows) {
        if (!row.key.startsWith(AUTHZ_MODE_PREFIX)) continue
        const area = row.key.slice(AUTHZ_MODE_PREFIX.length)
        const mode = parseAuthzModeValue(row.value)
        if (area === '' || mode === null) continue
        modes[area] = mode
    }
    return modes
}

/** The kill switch: `authz.killSwitch = shadow` in settings, or `AUTHZ_KILL_SWITCH=shadow` in the environment. */
export function killSwitchFrom(
    rows: readonly AuthzSettingsRow[],
    env: NodeJS.ProcessEnv = process.env
): AuthzMode | null {
    const row = rows.find((entry) => entry.key === AUTHZ_KILL_SWITCH_KEY)
    const fromRow = parseAuthzModeValue(row?.value)
    if (fromRow === 'shadow') return 'shadow'
    return env.AUTHZ_KILL_SWITCH?.trim().toLowerCase() === 'shadow'
        ? 'shadow'
        : null
}

/**
 * The mode one permission is decided in.
 *
 * A kill switch returns `shadow` for an area that was enforcing; it returns `off` unchanged, because an app that never
 * opted in has no gate to keep running.
 */
export function modeForArea(
    permission: string,
    modes: AuthzAreaModes,
    fallback: AuthzMode,
    killSwitch: AuthzMode | null
): AuthzMode {
    if (killSwitch === 'shadow') return fallback === 'off' ? 'off' : 'shadow'
    // An unknown area inherits the process default (usually `off` during the migration).
    return modes[permissionAreaOf(permission)] ?? fallback
}
