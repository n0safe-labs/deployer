/**
 * What the orchestrator needs from the wizard's trigger payload, and the one
 * decision about which database the local install targets.
 */

export interface LocalInstallPayload {
    readonly adminName: string
    readonly adminEmail: string
    readonly adminPassword: string
    /** The operator's own connection string, when they supplied one. */
    readonly existingDatabaseUrl: string
}

/**
 * The admin and database choice of a LOCAL trigger, or `null` for anything the
 * job does not install: a restart (no payload), a remote join, or a payload too
 * incomplete to produce an administrator (`setupTriggerRefusal` rejects those
 * before the gate opens, so this is the second line of defence).
 *
 * The payload is read, never copied beyond this value; the caller drops it when
 * the job returns.
 */
export function localInstallPayloadOf(
    payload: unknown
): LocalInstallPayload | null {
    if (typeof payload !== 'object' || payload === null) return null
    const value = payload as Record<string, unknown>
    if (value.strategy !== 'local') return null
    if (
        typeof value.name !== 'string' ||
        value.name.trim() === '' ||
        typeof value.email !== 'string' ||
        value.email.trim() === '' ||
        typeof value.password !== 'string' ||
        value.password === ''
    ) {
        return null
    }
    return {
        adminName: value.name,
        adminEmail: value.email,
        adminPassword: value.password,
        existingDatabaseUrl:
            typeof value.existingDatabaseUrl === 'string'
                ? value.existingDatabaseUrl.trim()
                : '',
    }
}

/**
 * Which database the job installs into — the precedence of
 * `resolveSetupDatabaseUrl` (local-initialization.service.ts), which the API
 * applied to the same inputs:
 *
 *   1. the deployment-managed URL (`MANAGED_GLOBAL_DB_*`) wins outright: it is the
 *      one every app's pool reads, so the seeded admin and the sign-in agree;
 *   2. a DIFFERENT operator URL next to a managed one is REFUSED, not ignored —
 *      honouring it would create an admin the sign-in can never find;
 *   3. otherwise the operator's URL.
 *
 * The API's fourth source (a URL persisted in `node_config`) adds nothing here:
 * the gate persists `explicit ?? managed` into that row when it opens, so the
 * row can only ever repeat one of the two inputs above.
 *
 * The orchestrator's local install path ensures the database directly before
 * split-database provisioning; there is no "spawn a database" outcome in this
 * resolver. No URL is an error that says so.
 */
export function resolveInstallDatabaseUrl(source: {
    readonly managedUrl: string | null
    readonly explicitUrl: string
}): string {
    const managed = source.managedUrl?.trim() ?? ''
    const explicit = source.explicitUrl.trim()

    if (managed !== '') {
        if (explicit !== '' && explicit !== managed) {
            throw new Error(
                'This deployment manages its own database (MANAGED_GLOBAL_DB_ENABLED), so the install cannot use the supplied database URL — the platform would still connect to the managed one'
            )
        }
        return managed
    }
    if (explicit !== '') return explicit

    throw new Error(
        'No database to install into: the install job needs a connection string — supply an existing database URL, or have the deployment provide one (MANAGED_GLOBAL_DB_*)'
    )
}
