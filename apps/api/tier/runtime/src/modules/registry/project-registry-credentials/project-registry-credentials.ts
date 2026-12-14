import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    findRegistryCredential,
    normalizeRegistryHost,
    type RegistryCredential,
} from '@deployer/docker'
import { services } from '@deployer/schema/global/project/deployment'
import { registries } from '@deployer/schema/global/fleet/registries'
import { projectRegistryCredentials } from '@deployer/schema/global/runtime/project-registry-credential'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import {
    ProjectRegistryCredentialStore,
    type ProjectRegistryCredentialRecord,
} from '../repositories/project-registry-credential.store'

/**
 * C05 / FEAT-041 — per-project push/pull credentials.
 *
 * ── WHERE THE SECRET GOES ───────────────────────────────────────────────────
 * The store's `password` column is `encryptedText`; an insert writes the sealed
 * envelope, a read opens it, and the only shapes that leave this file are
 * `RegistryCredential` (for the OCI `Authorization` header) and the view below
 * (`hasPassword`, never the value). Nothing here logs a credential.
 *
 * ── ONE CREDENTIAL PER HOST PER PROJECT ─────────────────────────────────────
 * The host is normalized with the same `normalizeRegistryHost` the deploy path
 * uses (`index.docker.io` → `docker.io`, no scheme, lower-case). Saving a second
 * credential for the same host is a conflict, not a silent overwrite: the image
 * reference must resolve to exactly one row.
 */

/** Owner/maintainer/deployer may READ credentials (a deploy needs the pull auth). */
export const PROJECT_REGISTRY_READ_ROLES = [
    'owner',
    'maintainer',
    'deployer',
] as const

/** Only owner/maintainer may write one: it can push to the project's namespace. */
export const PROJECT_REGISTRY_WRITE_ROLES = ['owner', 'maintainer'] as const

/** The read model: the secret is replaced by `hasPassword`. */
export type ProjectRegistryCredentialView = {
    readonly id: string
    readonly projectId: string
    readonly name: string
    readonly host: string
    readonly username: string
    readonly hasPassword: boolean
    readonly isActive: boolean
    readonly lastUsedAt: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

/** A resolved credential plus the project row it came from (for `last_used_at`). */
export type ResolvedProjectRegistryCredential = {
    readonly credential: RegistryCredential
    readonly projectCredentialId: string | null
}

export type ProjectRegistryCredentialSaveInput = {
    readonly id?: string | undefined
    readonly projectId: string
    readonly name: string
    readonly host: string
    readonly username: string
    readonly password?: string | undefined
    readonly isActive?: boolean | undefined
}

const HOST_CHARACTERS = /^[a-z0-9._:[\]]+$/

/**
 * The canonical host a credential is stored under.
 *
 * `normalizeRegistryHost` already lower-cases, strips a scheme/trailing slash and
 * maps every Docker Hub alias to `docker.io`; this adds the one check it does not
 * make — a host must be a host, not a URL with a path. A value it cannot accept
 * returns `null`, so the service can refuse it with a sentence instead of storing
 * something no image reference can match.
 */
export function normalizeProjectRegistryHost(value: string): string | null {
    const normalized = normalizeRegistryHost(value)
    if (normalized.length === 0) return null
    if (!HOST_CHARACTERS.test(normalized)) return null
    if (normalized.includes('/') || normalized.includes('@')) return null
    return normalized
}

/** The values the credential screen may see; never the password. */
export function toProjectRegistryCredentialView(
    record: ProjectRegistryCredentialRecord
): ProjectRegistryCredentialView {
    return {
        id: record.id,
        projectId: record.projectId,
        name: record.name,
        host: record.host,
        username: record.username,
        hasPassword: record.password.length > 0,
        isActive: record.isActive,
        lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
        createdAt: record.createdAt.toISOString(),
        updatedAt: record.updatedAt.toISOString(),
    }
}

function readFailure(): RuntimeInvalid {
    return new RuntimeInvalid({
        reason: 'The project registry credentials could not be read.',
    })
}

function wrap<A, R>(
    effect: Effect.Effect<A, unknown, R>
): Effect.Effect<A, RuntimeInvalid, R> {
    return effect.pipe(Effect.mapError(() => readFailure()))
}

/** The project a service belongs to, or null when the service does not exist. */
function projectIdForService(
    serviceId: string
): Effect.Effect<
    string | null,
    RuntimeInvalid,
    RuntimeDb | RuntimeDatabasePort
> {
    return wrap(
        Effect.gen(function* () {
            const database = yield* RuntimeDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .select({ projectId: services.projectId })
                    .from(services)
                    .where(eq(services.id, serviceId))
                    .limit(1)
                return row?.projectId ?? null
            })
        })
    )
}

/**
 * W1's build path: every ACTIVE credential of the service's project, as the
 * engine `RegistryCredential` shape. The caller resolves the one matching a base
 * image with `findRegistryCredential`; a build needs them all because the
 * Dockerfile names its own base-image hosts.
 *
 * Returns `[]` for a service that does not exist — a build of a vanished service
 * is refused earlier by the deployment path, and inventing a credential here
 * would be worse than an anonymous attempt.
 */
export const projectRegistryCredentialsForService = (
    serviceId: string
): Effect.Effect<
    readonly RegistryCredential[],
    RuntimeInvalid,
    RuntimeDb | RuntimeDatabasePort
> =>
    Effect.gen(function* () {
        const projectId = yield* projectIdForService(serviceId)
        if (projectId === null) return []
        const database = yield* RuntimeDb
        const rows = yield* wrap(
            database.use(async (db) =>
                db
                    .select({
                        host: projectRegistryCredentials.host,
                        username: projectRegistryCredentials.username,
                        password: projectRegistryCredentials.password,
                    })
                    .from(projectRegistryCredentials)
                    .where(eq(projectRegistryCredentials.projectId, projectId))
            )
        )
        return rows
            .filter((row) => row.password.length > 0)
            .map((row) => ({
                host: row.host,
                username: row.username,
                password: row.password,
            }))
    })

/**
 * W1's pull path: the active project credential that serves `image`, or null.
 *
 * A credential row that is disabled, or has no password, is skipped rather than
 * returned half-usable: the caller then fails with the anonymous-pull error
 * instead of sending an empty secret.
 */
export const projectRegistryCredentialForImage = (
    serviceId: string,
    image: string
): Effect.Effect<
    RegistryCredential | null,
    RuntimeInvalid,
    RuntimeDb | RuntimeDatabasePort
> =>
    Effect.gen(function* () {
        const projectId = yield* projectIdForService(serviceId)
        if (projectId === null) return null
        const database = yield* RuntimeDb
        const rows = yield* wrap(
            database.use(async (db) =>
                db
                    .select({
                        host: projectRegistryCredentials.host,
                        username: projectRegistryCredentials.username,
                        password: projectRegistryCredentials.password,
                        isActive: projectRegistryCredentials.isActive,
                    })
                    .from(projectRegistryCredentials)
                    .where(eq(projectRegistryCredentials.projectId, projectId))
            )
        )
        return findRegistryCredential(
            image,
            rows
                .filter((row) => row.isActive && row.password.length > 0)
                .map((row) => ({
                    host: row.host,
                    username: row.username,
                    password: row.password,
                }))
        )
    })

/**
 * The platform credential for an image (fleet's `registries`), when the project
 * has none. Read through the same codec, so this is an ordinary decrypted read.
 */
export function platformRegistryCredentialForImage(
    image: string
): Effect.Effect<
    RegistryCredential | null,
    RuntimeInvalid,
    RuntimeDb | RuntimeDatabasePort
> {
    return wrap(
        Effect.gen(function* () {
            const database = yield* RuntimeDb
            const rows = yield* database.use(async (db) =>
                db
                    .select({
                        host: registries.host,
                        username: registries.username,
                        password: registries.password,
                        isActive: registries.isActive,
                    })
                    .from(registries)
            )
            return findRegistryCredential(
                image,
                rows
                    .filter((row) => row.isActive && row.password.length > 0)
                    .map((row) => ({
                        host: row.host,
                        username: row.username,
                        password: row.password,
                    }))
            )
        })
    )
}

export type ProjectRegistryCredentialsShape = ProjectRegistryCredentialsImpl

class ProjectRegistryCredentialsImpl {
    private assertAccess(
        projectId: string,
        requesterId: string,
        roles: readonly ('owner' | 'maintainer' | 'deployer')[]
    ) {
        return Effect.gen(function* () {
            const access = yield* ProjectAccessService
            return yield* access.assertProjectAccess(projectId, requesterId, [
                ...roles,
            ])
        })
    }

    list(projectId: string, requesterId: string) {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertAccess(
                projectId,
                requesterId,
                PROJECT_REGISTRY_READ_ROLES
            )
            const store = yield* ProjectRegistryCredentialStore
            const rows = yield* store.list(projectId)
            return rows.map(toProjectRegistryCredentialView)
        })
    }

    save(requesterId: string, input: ProjectRegistryCredentialSaveInput) {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertAccess(
                input.projectId,
                requesterId,
                PROJECT_REGISTRY_WRITE_ROLES
            )
            const store = yield* ProjectRegistryCredentialStore
            const name = input.name.trim()
            const username = input.username.trim()
            if (name.length === 0) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'A credential needs a name.',
                    })
                )
            }
            if (username.length === 0) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'A credential needs a username or token owner.',
                    })
                )
            }
            const host = normalizeProjectRegistryHost(input.host)
            if (host === null) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: 'Enter a registry host such as ghcr.io or registry.example:5000 — no scheme and no path.',
                    })
                )
            }
            const existingForHost = yield* store.findByHost(
                input.projectId,
                host
            )
            if (existingForHost !== null && existingForHost.id !== input.id) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: `This project already has a credential for '${host}'. Edit that credential instead of adding a second one.`,
                    })
                )
            }

            if (input.id === undefined) {
                if (input.password === undefined) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'A password or token is required for a new registry credential.',
                        })
                    )
                }
                const created = yield* store.insert({
                    projectId: input.projectId,
                    name,
                    host,
                    username,
                    password: input.password,
                    isActive: input.isActive ?? true,
                })
                return toProjectRegistryCredentialView(created)
            }

            const existing = yield* store.findById(input.projectId, input.id)
            if (existing === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Registry credential '${input.id}' not found`,
                    })
                )
            }
            const updated = yield* store.update(input.id, {
                name,
                host,
                username,
                ...(input.password === undefined
                    ? {}
                    : { password: input.password }),
                ...(input.isActive === undefined
                    ? {}
                    : { isActive: input.isActive }),
            })
            return toProjectRegistryCredentialView(updated)
        })
    }

    remove(requesterId: string, projectId: string, id: string) {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertAccess(
                projectId,
                requesterId,
                PROJECT_REGISTRY_WRITE_ROLES
            )
            const store = yield* ProjectRegistryCredentialStore
            const removed = yield* store.remove(projectId, id)
            if (!removed) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Registry credential '${id}' not found`,
                    })
                )
            }
            return { removed: true as const }
        })
    }

    resolveForProjectImage(projectId: string, image: string) {
        return Effect.gen(function* () {
            const store = yield* ProjectRegistryCredentialStore
            const projectRows = (yield* store.list(projectId)).filter(
                (row) => row.isActive && row.password.length > 0
            )
            const projectMatch = findRegistryCredential(
                image,
                projectRows.map((row) => ({
                    host: row.host,
                    username: row.username,
                    password: row.password,
                }))
            )
            if (projectMatch !== null) {
                const row = projectRows.find((candidate) =>
                    findRegistryCredential(image, [
                        {
                            host: candidate.host,
                            username: candidate.username,
                            password: candidate.password,
                        },
                    ])
                )
                return {
                    credential: projectMatch,
                    projectCredentialId: row?.id ?? null,
                }
            }
            const platform = yield* platformRegistryCredentialForImage(image)
            return platform === null
                ? null
                : { credential: platform, projectCredentialId: null }
        })
    }

    markUsed(id: string) {
        return Effect.gen(function* () {
            const store = yield* ProjectRegistryCredentialStore
            yield* store.markUsed(id)
        })
    }
}

export class ProjectRegistryCredentials extends Context.Service<
    ProjectRegistryCredentials,
    ProjectRegistryCredentialsShape
>()('runtime/ProjectRegistryCredentials') {
    static readonly live = ProjectRegistryCredentialsImpl
}
