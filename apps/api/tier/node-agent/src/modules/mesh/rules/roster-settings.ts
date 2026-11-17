/**
 * Which replicated settings are secrets, and whether they are allowed on the roster at all (NET-007).
 *
 * The edge state (`edge.<provider>`) carries a connector token, and a future sealed-secret kind will carry more. Today
 * that value is gossiped to every member and persisted in every agent's store, so a revoked or stolen node keeps it.
 * `MESH_ROSTER_SECRETS=local` keeps these keys on the node they were written to — which is the correct interim when the
 * connector is pinned to that node, and the only truthful option until NET-077 seals a value to an audience.
 *
 * Default `replicate` is deliberate: an edge connector may be scheduled on any node, and silently withholding its state
 * would break tunnels rather than protect them. The full fix is node-scoped sealed secrets (NET-077), not a default that
 * looks safe and is not.
 */

/** Setting namespaces whose values are credentials, never cluster facts. */
const SECRET_SETTING_PREFIXES = ['edge.', 'secret.'] as const

export type RosterSecretsMode = 'replicate' | 'local'

export function isSecretSettingKey(key: string): boolean {
    return SECRET_SETTING_PREFIXES.some((prefix) => key.startsWith(prefix))
}

/** `MESH_ROSTER_SECRETS=local` (or `true`/`1`) keeps secret settings off the gossip channel. */
export function rosterSecretsMode(raw: string | undefined): RosterSecretsMode {
    const value = (raw ?? '').trim().toLowerCase()
    return value === 'local' || value === 'true' || value === '1'
        ? 'local'
        : 'replicate'
}

export function rosterSecretsKeepLocal(): boolean {
    return rosterSecretsMode(process.env.MESH_ROSTER_SECRETS) === 'local'
}
