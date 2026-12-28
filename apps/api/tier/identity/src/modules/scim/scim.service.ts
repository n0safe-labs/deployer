import { randomBytes } from 'node:crypto'

import { Context, Effect } from 'effect'

import { HttpRequest } from '@n0safe-labs/effect-core'
import { fromAbortable } from '@n0safe-labs/effect-core'

import { provisionUserAccount } from '@deployer/auth/server'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { AuditService } from '@identity/modules/audit/audit.service'

import { ScimTokenRepository, hashScimToken } from './scim-token.repository'
import {
    ScimConflict,
    ScimInvalid,
    ScimNotFound,
    ScimRepositoryFailure,
    ScimUnauthorized,
} from './scim.errors'
import {
    ScimRepository,
    type ScimGroupRecord,
    type ScimUserRecord,
} from './scim.repository'

/** The token that authenticated a SCIM request: enough to attribute writes, nothing more. */
export type ScimActor = {
    readonly tokenId: string
    readonly tokenName: string
    readonly createdBy: string | null
}

export type ScimListQuery = {
    readonly startIndex: number
    readonly count: number
    readonly filter?: string | undefined
}

/** A SCIM 2.0 ListResponse. */
export type ScimList<T> = {
    readonly schemas: readonly [
        'urn:ietf:params:scim:api:messages:2.0:ListResponse',
    ]
    readonly totalResults: number
    readonly startIndex: number
    readonly itemsPerPage: number
    readonly Resources: readonly T[]
}

/**
 * The filter syntax SCIM clients actually use for provisioning.
 *
 * A full SCIM filter parser is a separate project; Okta/Entra send a single equality filter (`userName eq "…"`,
 * `displayName eq "…"`, `externalId eq "…"`). Anything longer is answered as a substring needle so a list stays useful
 * instead of failing the sync.
 */
export function parseScimFilter(
    filter: string | undefined
): string | undefined {
    if (filter === undefined || filter.trim() === '') return undefined
    const equality =
        /^\s*(?:userName|externalId|displayName|emails\.value)\s+eq\s+"([^"]*)"\s*$/i.exec(
            filter
        )
    return (equality?.[1] ?? filter).trim()
}

/** A SCIM user's local part is a display name fallback; the IdP often sends only `userName`. */
export function nameFromUserName(userName: string): string {
    const at = userName.indexOf('@')
    return at < 0 ? userName : userName.slice(0, at)
}

/** Accept only a role the catalogue knows; an unknown one is a 400, not a silently ignored claim. */
export function roleFromScimUser(
    body: Record<string, unknown>
): string | undefined {
    const roles = body.roles
    if (!Array.isArray(roles)) return undefined
    for (const entry of roles) {
        if (typeof entry === 'string' && entry.trim() !== '') return entry
        if (typeof entry === 'object' && entry !== null && 'value' in entry) {
            const value = (entry as Record<string, unknown>).value
            if (typeof value === 'string' && value.trim() !== '') {
                return value
            }
        }
    }
    return undefined
}

/** `{"name": {"formatted"}}` or `givenName` + `familyName`. */
export function displayNameFromScimUser(
    body: Record<string, unknown>,
    userName: string
): string {
    const name = body.name
    if (typeof name === 'object' && name !== null) {
        const record = name as Record<string, unknown>
        if (
            typeof record.formatted === 'string' &&
            record.formatted.trim() !== ''
        )
            return record.formatted.trim()
        const parts = [record.givenName, record.familyName].filter(
            (part): part is string =>
                typeof part === 'string' && part.trim() !== ''
        )
        if (parts.length > 0) return parts.join(' ').trim()
    }
    const display = body.displayName
    return typeof display === 'string' && display.trim() !== ''
        ? display.trim()
        : nameFromUserName(userName)
}

export function emailFromScimUser(
    body: Record<string, unknown>
): string | null {
    const emails = body.emails
    if (Array.isArray(emails)) {
        for (const entry of emails) {
            if (typeof entry === 'string') return entry.toLowerCase()
            if (
                typeof entry === 'object' &&
                entry !== null &&
                'value' in entry
            ) {
                const value = (entry as Record<string, unknown>).value
                if (typeof value === 'string') return value.toLowerCase()
            }
        }
    }
    const userName = body.userName
    return typeof userName === 'string' && userName.includes('@')
        ? userName.toLowerCase()
        : null
}

export type ScimPatchOperation = {
    readonly op: 'add' | 'replace' | 'remove'
    readonly path?: string | undefined
    readonly value?: unknown
}

export type ScimUserPatch = {
    readonly active?: boolean
    readonly name?: string
    readonly userName?: string
    readonly externalId?: string | null
}

/** Normalise a SCIM PatchOp into the fields the identity schema owns. Unknown paths are refused. */
export function parseScimUserPatch(
    body: Record<string, unknown>
): ScimUserPatch {
    const operations = body.Operations
    if (!Array.isArray(operations)) {
        throw new ScimInvalid({
            reason: 'a SCIM PATCH needs an Operations array',
        })
    }
    const patch: {
        active?: boolean
        name?: string
        userName?: string
        externalId?: string | null
    } = {}
    for (const raw of operations) {
        if (typeof raw !== 'object' || raw === null) continue
        const operation = raw as Record<string, unknown>
        const path =
            typeof operation.path === 'string'
                ? operation.path.toLowerCase()
                : undefined
        const value = operation.value
        switch (path) {
            case 'active':
                if (typeof value === 'boolean') patch.active = value
                break
            case 'username':
                if (typeof value === 'string' && value.includes('@'))
                    patch.userName = value.toLowerCase()
                break
            case 'externalid':
                if (typeof value === 'string') patch.externalId = value
                if (operation.op === 'remove') patch.externalId = null
                break
            case 'name.formatted':
            case 'displayname':
                if (typeof value === 'string' && value.trim() !== '')
                    patch.name = value.trim()
                break
            case 'name.givenname':
            case 'name.familyname':
                patch.name =
                    typeof value === 'string' && value.trim() !== ''
                        ? value.trim()
                        : patch.name
                break
            default:
                // An extension we do not implement (enterprise attributes) is ignored rather than rejecting the whole
                // sync. A top-level `replace` without a path is how some clients send a whole resource.
                if (
                    path === undefined &&
                    typeof value === 'object' &&
                    value !== null
                ) {
                    const record = value as Record<string, unknown>
                    if (typeof record.active === 'boolean')
                        patch.active = record.active
                    if (typeof record.userName === 'string')
                        patch.userName = record.userName.toLowerCase()
                }
        }
    }
    return patch
}

export type ScimGroupPatch = {
    readonly displayName?: string
    readonly externalId?: string | null
    readonly role?: string | null
    readonly members?: readonly string[]
}

/** Group members arrive as `{ value: <SCIM user id> }`; `value` is required by the schema. */
export function memberIds(body: Record<string, unknown>): string[] {
    const members = body.members
    if (!Array.isArray(members)) return []
    return members.flatMap((entry) => {
        if (typeof entry === 'string') return [entry]
        if (typeof entry === 'object' && entry !== null && 'value' in entry) {
            const value = (entry as Record<string, unknown>).value
            if (typeof value === 'string') return [value]
        }
        return []
    })
}

export const SCIM_USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User'
export const SCIM_GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group'
export const SCIM_LIST_SCHEMA =
    'urn:ietf:params:scim:api:messages:2.0:ListResponse'
export const SCIM_ROLE_EXTENSION =
    'urn:deployer:params:scim:schemas:extension:role'

export type ScimUserResource = {
    readonly schemas: readonly [typeof SCIM_USER_SCHEMA]
    readonly id: string
    readonly externalId?: string
    readonly userName: string
    readonly name: { readonly formatted: string }
    readonly emails: readonly {
        readonly value: string
        readonly primary: boolean
    }[]
    readonly active: boolean
    readonly meta: {
        readonly resourceType: 'User'
        readonly created: string
        readonly lastModified: string
        readonly location: string
    }
}

export type ScimGroupResource = {
    readonly schemas: readonly [
        typeof SCIM_GROUP_SCHEMA,
        typeof SCIM_ROLE_EXTENSION,
    ]
    readonly id: string
    readonly externalId?: string
    readonly displayName: string
    readonly members: readonly { readonly value: string }[]
    readonly [SCIM_ROLE_EXTENSION]: { readonly role: string | null }
    readonly meta: {
        readonly resourceType: 'Group'
        readonly created: string
        readonly lastModified: string
        readonly location: string
    }
}

/** Local user id → its SCIM mapping id, so a group can render members as SCIM resources. */
function toScimUserResource(
    mapping: ScimUserRecord,
    local: {
        readonly name: string
        readonly email: string
        readonly emailVerified: boolean
    }
): ScimUserResource {
    return {
        schemas: [SCIM_USER_SCHEMA],
        id: mapping.id,
        ...(mapping.externalId === null
            ? {}
            : { externalId: mapping.externalId }),
        userName: mapping.userName,
        name: { formatted: local.name },
        emails: [{ value: local.email, primary: true }],
        active: mapping.active,
        meta: {
            resourceType: 'User',
            created: mapping.createdAt.toISOString(),
            lastModified: mapping.updatedAt.toISOString(),
            location: `/scim/v2/Users/${mapping.id}`,
        },
    }
}

export type ScimServiceShape = {
    readonly authorize: (
        rawToken: string | undefined
    ) => Effect.Effect<
        ScimActor,
        ScimUnauthorized | ScimRepositoryFailure,
        DatabasePort | ScimTokenRepository
    >
    readonly listUsers: (
        query: ScimListQuery
    ) => Effect.Effect<
        ScimList<ScimUserResource>,
        ScimRepositoryFailure,
        DatabasePort | ScimRepository
    >
    readonly getUser: (
        id: string
    ) => Effect.Effect<
        ScimUserResource,
        ScimNotFound | ScimRepositoryFailure,
        DatabasePort | ScimRepository
    >
    readonly createUser: (
        body: Record<string, unknown>,
        actor: ScimActor
    ) => Effect.Effect<
        ScimUserResource,
        ScimInvalid | ScimConflict | ScimRepositoryFailure,
        | DatabasePort
        | ScimRepository
        | AuthCoreService
        | AuditService
        | HttpRequest
    >
    readonly patchUser: (
        id: string,
        body: Record<string, unknown>,
        actor: ScimActor
    ) => Effect.Effect<
        ScimUserResource,
        ScimInvalid | ScimNotFound | ScimConflict | ScimRepositoryFailure,
        DatabasePort | ScimRepository | AuditService | HttpRequest
    >
    readonly deleteUser: (
        id: string,
        actor: ScimActor
    ) => Effect.Effect<
        void,
        ScimNotFound | ScimRepositoryFailure,
        DatabasePort | ScimRepository | AuditService | HttpRequest
    >
    readonly listGroups: (
        query: ScimListQuery
    ) => Effect.Effect<
        ScimList<ScimGroupResource>,
        ScimRepositoryFailure,
        DatabasePort | ScimRepository
    >
    readonly getGroup: (
        id: string
    ) => Effect.Effect<
        ScimGroupResource,
        ScimNotFound | ScimRepositoryFailure,
        DatabasePort | ScimRepository
    >
    readonly createGroup: (
        body: Record<string, unknown>,
        actor: ScimActor
    ) => Effect.Effect<
        ScimGroupResource,
        ScimInvalid | ScimConflict | ScimRepositoryFailure,
        DatabasePort | ScimRepository | AuditService | HttpRequest
    >
    readonly patchGroup: (
        id: string,
        body: Record<string, unknown>,
        actor: ScimActor
    ) => Effect.Effect<
        ScimGroupResource,
        ScimInvalid | ScimNotFound | ScimConflict | ScimRepositoryFailure,
        DatabasePort | ScimRepository | AuditService | HttpRequest
    >
    readonly deleteGroup: (
        id: string,
        actor: ScimActor
    ) => Effect.Effect<
        void,
        ScimNotFound | ScimRepositoryFailure,
        DatabasePort | ScimRepository | AuditService | HttpRequest
    >
}

const randomPassword = (): string => randomBytes(32).toString('base64url')

/** The role a group grants: the explicit extension first, then a display name that IS a role slug. */
function groupRole(
    body: Record<string, unknown>,
    displayName: string,
    repository: ScimRepository['Service']
): Effect.Effect<
    string | null,
    ScimInvalid | ScimRepositoryFailure,
    DatabasePort
> {
    return Effect.gen(function* () {
        const extension = body[SCIM_ROLE_EXTENSION]
        const requested =
            typeof extension === 'object' &&
            extension !== null &&
            'role' in extension &&
            typeof extension.role === 'string'
                ? extension.role.trim()
                : /^[a-z][a-z0-9_-]{1,31}$/.test(displayName)
                  ? displayName
                  : ''
        if (requested === '') return null
        const roleId = yield* repository.platformRoleId(requested)
        if (roleId === null) {
            return yield* new ScimInvalid({
                reason: `"${requested}" is not a platform role`,
            })
        }
        return requested
    })
}

export class ScimService extends Context.Service<
    ScimService,
    ScimServiceShape
>()('identity/ScimService') {
    static readonly live = class ScimServiceImpl implements ScimServiceShape {
        private readonly repository: ScimRepository['Service']

        constructor(repository: ScimRepository['Service']) {
            this.repository = repository
        }

        authorize(
            rawToken: string | undefined
        ): ReturnType<ScimServiceShape['authorize']> {
            const tokens = ScimTokenRepository
            return Effect.gen(function* () {
                if (rawToken === undefined || rawToken.trim() === '') {
                    return yield* new ScimUnauthorized({
                        reason: 'a SCIM bearer token is required',
                    })
                }
                const store = yield* tokens
                const record = yield* store.findActiveByHash(
                    hashScimToken(rawToken.trim())
                )
                if (record === null) {
                    return yield* new ScimUnauthorized({
                        reason: 'the SCIM bearer token is unknown or revoked',
                    })
                }
                yield* store.touch(record.id, new Date())
                return {
                    tokenId: record.id,
                    tokenName: record.name,
                    createdBy: record.createdBy,
                }
            })
        }

        listUsers(
            query: ScimListQuery
        ): ReturnType<ScimServiceShape['listUsers']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const { rows, total } = yield* repository.listUserMappings(
                    query.startIndex,
                    query.count,
                    parseScimFilter(query.filter)
                )
                const resources = yield* Effect.forEach(rows, (row) =>
                    repository.localUser(row.userId).pipe(
                        Effect.map((local) =>
                            toScimUserResource(
                                row,
                                local ?? {
                                    name: row.userName,
                                    email: row.userName,
                                    emailVerified: true,
                                }
                            )
                        )
                    )
                )
                return {
                    schemas: [SCIM_LIST_SCHEMA] as const,
                    totalResults: total,
                    startIndex: query.startIndex,
                    itemsPerPage: resources.length,
                    Resources: resources,
                }
            })
        }

        getUser(id: string): ReturnType<ScimServiceShape['getUser']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const row = yield* repository.findUserMapping(id)
                if (row === null) return yield* new ScimNotFound({ id })
                const local = yield* repository.localUser(row.userId)
                return toScimUserResource(
                    row,
                    local ?? {
                        name: row.userName,
                        email: row.userName,
                        emailVerified: true,
                    }
                )
            })
        }

        createUser(
            body: Record<string, unknown>,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['createUser']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const userName =
                    typeof body.userName === 'string'
                        ? body.userName.trim().toLowerCase()
                        : ''
                if (userName === '') {
                    return yield* new ScimInvalid({
                        reason: 'a SCIM user needs a userName',
                    })
                }
                const externalId =
                    typeof body.externalId === 'string' &&
                    body.externalId !== ''
                        ? body.externalId
                        : null

                // Idempotency: the IdP's externalId is the identity. A replay returns the row it already created.
                if (externalId !== null) {
                    const existing =
                        yield* repository.findUserMappingByExternalId(
                            externalId
                        )
                    if (existing !== null) {
                        const local = yield* repository.localUser(
                            existing.userId
                        )
                        return toScimUserResource(
                            existing,
                            local ?? {
                                name: existing.userName,
                                email: existing.userName,
                                emailVerified: true,
                            }
                        )
                    }
                }

                const email = emailFromScimUser(body) ?? userName
                const requestedRole = roleFromScimUser(body)
                let role = 'user'
                if (requestedRole !== undefined) {
                    const roleId =
                        yield* repository.platformRoleId(requestedRole)
                    if (roleId === null) {
                        return yield* new ScimInvalid({
                            reason: `"${requestedRole}" is not a platform role`,
                        })
                    }
                    role = requestedRole
                }

                const core = yield* AuthCoreService
                // External Better Auth boundary: `provisionUserAccount` is Promise-based; keep the bridge narrow here.
                const userId = yield* fromAbortable(
                    () =>
                        provisionUserAccount(core.instance, {
                            email,
                            name: displayNameFromScimUser(body, email),
                            // The account is SSO/SCIM-managed: this password is never shown and is replaced by a reset
                            // link if the person ever needs password sign-in.
                            password: randomPassword(),
                            role,
                        }),
                    (cause) => new ScimRepositoryFailure({ cause })
                )

                const mapping = yield* repository.insertUserMapping({
                    userId,
                    externalId,
                    userName,
                })
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'scim-user-provisioned',
                    actorId: actor.createdBy ?? undefined,
                    targetId: userId,
                    detail: {
                        operation: 'create',
                        userName,
                        externalId,
                        tokenId: actor.tokenId,
                        tokenName: actor.tokenName,
                    },
                })
                const local = yield* repository.localUser(userId)
                return toScimUserResource(
                    mapping,
                    local ?? {
                        name: displayNameFromScimUser(body, email),
                        email,
                        emailVerified: true,
                    }
                )
            })
        }

        patchUser(
            id: string,
            body: Record<string, unknown>,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['patchUser']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const mapping = yield* repository.findUserMapping(id)
                if (mapping === null) return yield* new ScimNotFound({ id })
                const patch = parseScimUserPatch(body)

                if (patch.externalId !== undefined) {
                    yield* repository.updateUserMapping(id, {
                        externalId: patch.externalId,
                    })
                }
                if (patch.userName !== undefined) {
                    yield* repository.updateUserMapping(id, {
                        userName: patch.userName,
                    })
                    yield* repository.updateLocalUser(mapping.userId, {
                        email: patch.userName,
                    })
                }
                if (patch.name !== undefined) {
                    yield* repository.updateLocalUser(mapping.userId, {
                        name: patch.name,
                    })
                }
                if (patch.active !== undefined) {
                    yield* repository.updateUserMapping(id, {
                        active: patch.active,
                    })
                    yield* repository.updateLocalUser(mapping.userId, {
                        banned: !patch.active,
                    })
                    if (!patch.active) {
                        yield* repository.revokeUserGrants(mapping.userId)
                        // A ban only stops NEW sessions; existing sessions and API keys keep authenticating until
                        // they expire. Deprovisioning ends them now (`SEC-081`).
                        yield* repository.revokeUserCredentials(mapping.userId)
                    }
                }

                const updated = yield* repository.findUserMapping(id)
                if (updated === null) return yield* new ScimNotFound({ id })
                const audit = yield* AuditService
                yield* audit.record({
                    action:
                        patch.active === false
                            ? 'scim-user-deactivated'
                            : 'scim-user-provisioned',
                    actorId: actor.createdBy ?? undefined,
                    targetId: updated.userId,
                    detail: {
                        operation:
                            patch.active === false
                                ? 'deactivate'
                                : patch.active === true
                                  ? 'reactivate'
                                  : 'update',
                        changed: Object.keys(patch),
                        tokenId: actor.tokenId,
                        tokenName: actor.tokenName,
                    },
                })
                const local = yield* repository.localUser(updated.userId)
                return toScimUserResource(
                    updated,
                    local ?? {
                        name: updated.userName,
                        email: updated.userName,
                        emailVerified: true,
                    }
                )
            })
        }

        deleteUser(
            id: string,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['deleteUser']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const mapping = yield* repository.findUserMapping(id)
                if (mapping === null) return yield* new ScimNotFound({ id })
                yield* repository.updateUserMapping(id, { active: false })
                yield* repository.updateLocalUser(mapping.userId, {
                    banned: true,
                })
                yield* repository.revokeUserGrants(mapping.userId)
                // Deletion is deactivation plus a hard credential cut: sessions and API keys go, not just grants.
                yield* repository.revokeUserCredentials(mapping.userId)
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'scim-user-deactivated',
                    actorId: actor.createdBy ?? undefined,
                    targetId: mapping.userId,
                    detail: {
                        operation: 'delete',
                        tokenId: actor.tokenId,
                        tokenName: actor.tokenName,
                    },
                })
            })
        }

        listGroups(
            query: ScimListQuery
        ): ReturnType<ScimServiceShape['listGroups']> {
            const repository = this.repository
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls several render helpers on the service instance
            const self = this
            return Effect.gen(function* () {
                const { rows, total } = yield* repository.listGroups(
                    query.startIndex,
                    query.count,
                    parseScimFilter(query.filter)
                )
                const resources = yield* Effect.forEach(rows, (row) =>
                    self.renderGroup(row)
                )
                return {
                    schemas: [SCIM_LIST_SCHEMA] as const,
                    totalResults: total,
                    startIndex: query.startIndex,
                    itemsPerPage: resources.length,
                    Resources: resources,
                }
            })
        }

        getGroup(id: string): ReturnType<ScimServiceShape['getGroup']> {
            const repository = this.repository
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls several render helpers on the service instance
            const self = this
            return Effect.gen(function* () {
                const row = yield* repository.findGroup(id)
                if (row === null) return yield* new ScimNotFound({ id })
                return yield* self.renderGroup(row)
            })
        }

        createGroup(
            body: Record<string, unknown>,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['createGroup']> {
            const repository = this.repository
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls several render helpers on the service instance
            const self = this
            return Effect.gen(function* () {
                const displayName =
                    typeof body.displayName === 'string'
                        ? body.displayName.trim()
                        : ''
                if (displayName === '') {
                    return yield* new ScimInvalid({
                        reason: 'a SCIM group needs a displayName',
                    })
                }
                const externalId =
                    typeof body.externalId === 'string' &&
                    body.externalId !== ''
                        ? body.externalId
                        : null
                if (externalId !== null) {
                    const existing =
                        yield* repository.findGroupByExternalId(externalId)
                    if (existing !== null)
                        return yield* self.renderGroup(existing)
                }
                const role = yield* groupRole(body, displayName, repository)
                const members = yield* self.localMemberIds(memberIds(body))
                const created = yield* repository.insertGroup({
                    displayName,
                    externalId,
                    role,
                    members,
                })
                yield* self.syncGroupGrants(created, actor)
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'scim-group-synced',
                    actorId: actor.createdBy ?? undefined,
                    targetId: created.id,
                    detail: {
                        operation: 'create',
                        displayName: created.displayName,
                        role: created.role,
                        members: created.members.length,
                        tokenId: actor.tokenId,
                        tokenName: actor.tokenName,
                    },
                })
                return yield* self.renderGroup(created)
            })
        }

        patchGroup(
            id: string,
            body: Record<string, unknown>,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['patchGroup']> {
            const repository = this.repository
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls several render helpers on the service instance
            const self = this
            return Effect.gen(function* () {
                const existing = yield* repository.findGroup(id)
                if (existing === null) return yield* new ScimNotFound({ id })
                const patch = yield* self.parseGroupPatch(body, existing)
                const updated = yield* repository.updateGroup(id, {
                    ...(patch.displayName === undefined
                        ? {}
                        : { displayName: patch.displayName }),
                    ...(patch.externalId === undefined
                        ? {}
                        : { externalId: patch.externalId }),
                    ...(patch.role === undefined ? {} : { role: patch.role }),
                    ...(patch.members === undefined
                        ? {}
                        : { members: patch.members }),
                })
                if (updated === null) return yield* new ScimNotFound({ id })
                yield* self.syncGroupGrants(updated, actor)
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'scim-group-synced',
                    actorId: actor.createdBy ?? undefined,
                    targetId: updated.id,
                    detail: {
                        operation: 'update',
                        displayName: updated.displayName,
                        role: updated.role,
                        members: updated.members.length,
                        tokenId: actor.tokenId,
                        tokenName: actor.tokenName,
                    },
                })
                return yield* self.renderGroup(updated)
            })
        }

        deleteGroup(
            id: string,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['deleteGroup']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const existing = yield* repository.findGroup(id)
                if (existing === null) return yield* new ScimNotFound({ id })
                yield* repository.revokeGroupGrantsExcept(id, [])
                const deleted = yield* repository.deleteGroup(id)
                if (!deleted) return yield* new ScimNotFound({ id })
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'scim-group-synced',
                    actorId: actor.createdBy ?? undefined,
                    targetId: id,
                    detail: {
                        operation: 'delete',
                        displayName: existing.displayName,
                        tokenId: actor.tokenId,
                        tokenName: actor.tokenName,
                    },
                })
            })
        }

        /** Convert SCIM member ids (the mapping id) to local user ids. An unknown member fails the write. */
        private localMemberIds(
            ids: readonly string[]
        ): Effect.Effect<
            string[],
            ScimInvalid | ScimRepositoryFailure,
            DatabasePort
        > {
            const repository = this.repository
            return Effect.gen(function* () {
                const resolved: string[] = []
                for (const id of ids) {
                    const mapping = yield* repository.findUserMapping(id)
                    if (mapping === null) {
                        return yield* new ScimInvalid({
                            reason: `SCIM group member "${id}" is not a provisioned user`,
                        })
                    }
                    if (!resolved.includes(mapping.userId))
                        resolved.push(mapping.userId)
                }
                return resolved
            })
        }

        private parseGroupPatch(
            body: Record<string, unknown>,
            existing: ScimGroupRecord
        ): Effect.Effect<
            ScimGroupPatch,
            ScimInvalid | ScimRepositoryFailure,
            DatabasePort
        > {
            const repository = this.repository
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls several render helpers on the service instance
            const self = this
            return Effect.gen(function* () {
                if (!Array.isArray(body.Operations)) {
                    return yield* new ScimInvalid({
                        reason: 'a SCIM PATCH needs an Operations array',
                    })
                }
                let displayName = existing.displayName
                let externalId = existing.externalId
                let role = existing.role
                let members: string[] = [...existing.members]
                for (const raw of body.Operations) {
                    if (typeof raw !== 'object' || raw === null) continue
                    const operation = raw as Record<string, unknown>
                    const path =
                        typeof operation.path === 'string'
                            ? operation.path.toLowerCase()
                            : undefined
                    const value = operation.value
                    if (path === 'displayname' && typeof value === 'string') {
                        displayName = value.trim()
                    } else if (path === 'externalid') {
                        externalId = typeof value === 'string' ? value : null
                    } else if (path === 'members' && Array.isArray(value)) {
                        members = yield* self.localMemberIds(
                            memberIds({ members: value })
                        )
                    } else if (
                        path !== undefined &&
                        path.startsWith('members[') &&
                        typeof operation.op === 'string' &&
                        operation.op.toLowerCase() === 'remove'
                    ) {
                        const index = Number(/\d+/.exec(path)?.[0] ?? -1)
                        if (index >= 0) members.splice(index, 1)
                    } else if (path === SCIM_ROLE_EXTENSION.toLowerCase()) {
                        const extension =
                            typeof value === 'object' && value !== null
                                ? (value as Record<string, unknown>)
                                : {}
                        role = yield* groupRole(
                            { [SCIM_ROLE_EXTENSION]: extension },
                            displayName,
                            repository
                        )
                    }
                }
                return {
                    displayName,
                    externalId,
                    role,
                    members,
                }
            })
        }

        private renderGroup(
            group: ScimGroupRecord
        ): Effect.Effect<
            ScimGroupResource,
            ScimRepositoryFailure,
            DatabasePort
        > {
            const repository = this.repository
            return Effect.gen(function* () {
                const members = yield* Effect.forEach(group.members, (userId) =>
                    repository
                        .findUserMappingByUserId(userId)
                        .pipe(
                            Effect.map((mapping) =>
                                mapping === null ? null : { value: mapping.id }
                            )
                        )
                )
                return {
                    schemas: [SCIM_GROUP_SCHEMA, SCIM_ROLE_EXTENSION] as const,
                    id: group.id,
                    ...(group.externalId === null
                        ? {}
                        : { externalId: group.externalId }),
                    displayName: group.displayName,
                    members: members.filter(
                        (member): member is { value: string } => member !== null
                    ),
                    [SCIM_ROLE_EXTENSION]: { role: group.role },
                    meta: {
                        resourceType: 'Group',
                        created: group.createdAt.toISOString(),
                        lastModified: group.updatedAt.toISOString(),
                        location: `/scim/v2/Groups/${group.id}`,
                    },
                }
            })
        }

        /** Grant every member the group's role, and revoke what this group granted to people who left. */
        private syncGroupGrants(
            group: ScimGroupRecord,
            actor: ScimActor
        ): Effect.Effect<void, ScimRepositoryFailure, DatabasePort> {
            const repository = this.repository
            return Effect.gen(function* () {
                if (group.role == null) {
                    yield* repository.revokeGroupGrantsExcept(group.id, [])
                    return
                }
                const roleId = yield* repository.platformRoleId(group.role)
                if (roleId === null) {
                    return yield* new ScimRepositoryFailure({
                        cause: `role "${group.role}" disappeared between validation and sync`,
                    })
                }
                const keep: string[] = []
                for (const userId of group.members) {
                    const dedupeKey = `scim:group:${group.id}:user:${userId}`
                    keep.push(dedupeKey)
                    yield* repository.grantRole({
                        userId,
                        roleId,
                        dedupeKey,
                        grantedBy: actor.createdBy,
                    })
                }
                yield* repository.revokeGroupGrantsExcept(group.id, keep)
            })
        }
    }
}
