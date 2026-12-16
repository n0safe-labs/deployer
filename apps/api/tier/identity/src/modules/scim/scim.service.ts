import { randomBytes } from 'node:crypto'

import { Context, Effect } from 'effect'

import {
    CurrentActor,
    HttpRequest,
    fromAbortable,
    type Ambient,
} from '@n0safe-labs/effect-core'

import { provisionUserAccount } from '@deployer/auth/server'
import { roleHasPermission } from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

import { AuditService } from '@identity/modules/audit/audit.service'
import { RoleService } from '@identity/modules/role/role.service'

import { ScimTokenRepository, hashScimToken } from './scim-token.repository'
import {
    ScimConflict,
    ScimForbidden,
    ScimInvalid,
    ScimNotFound,
    ScimRepositoryFailure,
    ScimUnauthorized,
    isUniqueViolation,
    type ScimErrorType,
} from './scim.errors'
import {
    assertScimFilterForResource,
    compileScimFilter,
    evaluateScimFilter,
    parseScimFilterAst,
    type ScimFilterAttributes,
    type ScimFilterNode,
    type ScimFilterResource,
} from './scim.filter'
import {
    SCIM_ROLE_EXTENSION,
    applyUserPatch,
    groupPatchRoleValue,
    memberIdsFromPatchValue,
    parseGroupPatchPath,
    parseScimUserPatch,
    validatePatchRequest,
    type ScimPatchOperation,
} from './scim.patch'
import {
    ScimRepository,
    type ScimGroupRecord,
    type ScimUserRecord,
} from './scim.repository'

export { parseScimUserPatch, SCIM_ROLE_EXTENSION }
export type { ScimPatchOperation }

export const SCIM_MAX_RESULTS = 200

const ORGANIZATION_ROLES = ['owner', 'admin', 'member', 'viewer'] as const
type OrganizationRole = (typeof ORGANIZATION_ROLES)[number]

function isOrganizationRole(value: string): value is OrganizationRole {
    return (ORGANIZATION_ROLES as readonly string[]).includes(value)
}

/** The token that authenticated a SCIM request: enough to attribute and scope writes, nothing more. */
export type ScimActor = {
    readonly tokenId: string
    readonly tokenName: string
    readonly createdBy: string | null
    /** Organization scope of the token; null is the legacy platform scope. */
    readonly organizationId: string | null
}

/** Normalise an actor's tenant scope (older test doubles may omit the field). */
function actorOrganizationId(actor: ScimActor): string | null {
    return actor.organizationId ?? null
}

function toAdminGroupView(group: ScimGroupRecord): ScimGroupAdminView {
    return {
        id: group.id,
        organizationId: group.organizationId,
        displayName: group.displayName,
        externalId: group.externalId,
        role: group.role,
        memberCount: group.members.length,
        createdAt: group.createdAt,
        updatedAt: group.updatedAt,
    }
}

export type ScimListQuery = {
    readonly startIndex: number
    readonly count: number
    readonly filter?: string | undefined
}

/** A SCIM group as the admin surface lists it. */
export type ScimGroupAdminView = {
    readonly id: string
    readonly organizationId: string | null
    readonly displayName: string
    readonly externalId: string | null
    readonly role: string | null
    readonly memberCount: number
    readonly createdAt: Date
    readonly updatedAt: Date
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
 * Parse a simple SCIM equality filter through the real parser (legacy helper).
 * Anything that is not a single `attr eq "value"` on a supported identity
 * attribute is rejected as an invalid filter instead of being treated as a
 * substring needle. The SCIM endpoints use `parseScimFilterAst` directly.
 */
export function parseScimFilter(
    filter: string | undefined
): string | undefined {
    const ast = parseScimFilterAst(filter)
    if (ast === undefined) return undefined
    if (
        ast.type === 'compare' &&
        ast.operator === 'eq' &&
        typeof ast.value === 'string' &&
        ast.path.valueFilter === undefined &&
        ast.path.subAttribute === undefined &&
        ['username', 'externalid', 'displayname', 'emails.value'].includes(
            ast.path.attribute.toLowerCase()
        )
    ) {
        return ast.value
    }
    throw new ScimInvalid({
        reason: 'a simple equality filter is required here; use the SCIM filter parser for compound filters',
        scimType: 'invalidFilter',
    })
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

type LocalUserView = {
    readonly name: string
    readonly email: string
    readonly emailVerified: boolean
}

function localView(
    mapping: ScimUserRecord,
    local: LocalUserView | null
): LocalUserView {
    return (
        local ?? {
            name: mapping.userName,
            email: mapping.userName,
            emailVerified: true,
        }
    )
}

function toScimUserResource(
    mapping: ScimUserRecord,
    local: LocalUserView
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

function userFilterAttributes(
    mapping: ScimUserRecord,
    local: LocalUserView
): ScimFilterAttributes {
    const parts = local.name.trim().split(/\s+/).filter(Boolean)
    const givenName = parts[0] ?? ''
    const familyName = parts.slice(1).join(' ')
    return {
        id: mapping.id,
        userName: mapping.userName,
        externalId: mapping.externalId,
        active: mapping.active,
        displayName: local.name,
        name: {
            formatted: local.name,
            givenName,
            familyName,
        },
        emails: [{ value: local.email, type: 'work', primary: true }],
        roles: [],
        groups: [],
    }
}

function groupFilterAttributes(group: ScimGroupRecord): ScimFilterAttributes {
    return {
        id: group.id,
        displayName: group.displayName,
        externalId: group.externalId,
        role: group.role,
    }
}

function normalizeScimPage(query: ScimListQuery): {
    readonly startIndex: number
    readonly count: number
    readonly offset: number
} {
    const rawStart = Number.isFinite(query.startIndex)
        ? Math.trunc(query.startIndex)
        : 1
    const startIndex = Math.max(1, rawStart)
    const rawCount = Number.isFinite(query.count)
        ? Math.trunc(query.count)
        : 100
    const count = Math.max(0, Math.min(rawCount, SCIM_MAX_RESULTS))
    return { startIndex, count, offset: startIndex - 1 }
}

function scimTry<T>(
    use: () => T,
    fallbackType: ScimErrorType = 'invalidSyntax'
): Effect.Effect<T, ScimInvalid> {
    return Effect.try({
        try: use,
        catch: (cause) =>
            cause instanceof ScimInvalid
                ? cause
                : new ScimInvalid({
                      reason: 'invalid SCIM request',
                      scimType: fallbackType,
                  }),
    })
}

/** Read the requested role from the custom extension, or a display name that IS a role slug. */
function requestedGroupRole(
    body: Record<string, unknown>,
    displayName: string
): string | null {
    const extension = body[SCIM_ROLE_EXTENSION]
    if (extension !== undefined) {
        if (typeof extension === 'string') {
            const trimmed = extension.trim()
            return trimmed === '' ? null : trimmed
        }
        if (typeof extension === 'object' && extension !== null) {
            if (!('role' in extension)) return null
            const role = (extension as Record<string, unknown>).role
            if (role === null || role === undefined) return null
            if (typeof role !== 'string') {
                throw new ScimInvalid({
                    reason: 'role extension value must be a string',
                    scimType: 'invalidValue',
                })
            }
            const trimmed = role.trim()
            return trimmed === '' ? null : trimmed
        }
        throw new ScimInvalid({
            reason: 'role extension must be a string or { role } object',
            scimType: 'invalidValue',
        })
    }
    return /^[a-z][a-z0-9_-]{1,31}$/.test(displayName) ? displayName : null
}

/** Resolve/validate a group role for the group's tenant scope. */
function validateGroupRole(
    requested: string | null,
    organizationScoped: boolean,
    repository: ScimRepository['Service']
): Effect.Effect<
    string | null,
    ScimInvalid | ScimRepositoryFailure,
    DatabasePort
> {
    if (requested === null) return Effect.succeed(null)
    if (organizationScoped) {
        if (!isOrganizationRole(requested)) {
            return Effect.fail(
                new ScimInvalid({
                    reason: `"${requested}" is not an organization role`,
                    scimType: 'invalidValue',
                })
            )
        }
        return Effect.succeed(requested)
    }
    return Effect.gen(function* () {
        const roleId = yield* repository.platformRoleId(requested)
        if (roleId === null) {
            return yield* new ScimInvalid({
                reason: `"${requested}" is not a platform role`,
                scimType: 'invalidValue',
            })
        }
        return requested
    })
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
        query: ScimListQuery,
        actor: ScimActor
    ) => Effect.Effect<
        ScimList<ScimUserResource>,
        ScimInvalid | ScimRepositoryFailure,
        DatabasePort | ScimRepository
    >
    readonly getUser: (
        id: string,
        actor: ScimActor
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
    readonly replaceUser: (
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
        ScimNotFound | ScimConflict | ScimRepositoryFailure,
        DatabasePort | ScimRepository | AuditService | HttpRequest
    >
    readonly listGroups: (
        query: ScimListQuery,
        actor: ScimActor
    ) => Effect.Effect<
        ScimList<ScimGroupResource>,
        ScimInvalid | ScimRepositoryFailure,
        DatabasePort | ScimRepository
    >
    readonly getGroup: (
        id: string,
        actor: ScimActor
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
    readonly replaceGroup: (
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
    /** Admin console read: every SCIM group, optionally narrowed to one tenant scope. */
    readonly listGroupsForAdmin: (filters?: {
        readonly organizationId?: string | undefined
    }) => Effect.Effect<
        ScimGroupAdminView[],
        ScimForbidden | ScimRepositoryFailure,
        Ambient | DatabasePort | ScimRepository
    >
    /**
     * Admin console role edit. An org-scoped group takes only the org role ladder; a legacy platform group takes an
     * existing platform role. `null` clears the mapping.
     */
    readonly setGroupRole: (
        id: string,
        role: string | null
    ) => Effect.Effect<
        ScimGroupAdminView,
        | ScimForbidden
        | ScimInvalid
        | ScimNotFound
        | ScimConflict
        | ScimRepositoryFailure,
        Ambient | DatabasePort | ScimRepository | RoleService | AuditService
    >
}

const randomPassword = (): string => randomBytes(32).toString('base64url')

function parseFilterForList(
    filter: string | undefined,
    resource: ScimFilterResource
): Effect.Effect<ScimFilterNode | undefined, ScimInvalid> {
    return Effect.gen(function* () {
        const ast = yield* scimTry(
            () => parseScimFilterAst(filter),
            'invalidFilter'
        )
        if (ast !== undefined) {
            yield* scimTry(() => {
                assertScimFilterForResource(ast, resource)
            }, 'invalidFilter')
        }
        return ast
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
                    organizationId: record.organizationId ?? null,
                }
            })
        }

        listUsers(
            query: ScimListQuery,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['listUsers']> {
            const repository = this.repository
            const organizationId = actorOrganizationId(actor)
            return Effect.gen(function* () {
                const filter = yield* parseFilterForList(query.filter, 'User')
                const matches =
                    filter === undefined ? undefined : compileScimFilter(filter)
                // ponytail: evaluates the filter over the tenant's mappings in memory; push the compiled predicate into SQL when a tenant's row count makes this scan costly.
                const rows = yield* repository.listUserMappings(organizationId)
                const page = normalizeScimPage(query)
                const resources: ScimUserResource[] = []
                let total = 0
                for (const row of rows) {
                    const local = yield* repository.localUser(row.userId)
                    const resolved = localView(row, local)
                    if (
                        matches !== undefined &&
                        !matches(userFilterAttributes(row, resolved))
                    ) {
                        continue
                    }
                    total += 1
                    if (total > page.offset && resources.length < page.count) {
                        resources.push(toScimUserResource(row, resolved))
                    }
                }
                return {
                    schemas: [SCIM_LIST_SCHEMA] as const,
                    totalResults: total,
                    startIndex: page.startIndex,
                    itemsPerPage: resources.length,
                    Resources: resources,
                }
            })
        }

        getUser(
            id: string,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['getUser']> {
            const repository = this.repository
            const organizationId = actorOrganizationId(actor)
            return Effect.gen(function* () {
                const row = yield* repository.findUserMapping(
                    id,
                    organizationId
                )
                if (row === null) return yield* new ScimNotFound({ id })
                const local = yield* repository.localUser(row.userId)
                return toScimUserResource(row, localView(row, local))
            })
        }

        createUser(
            body: Record<string, unknown>,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['createUser']> {
            const repository = this.repository
            const organizationId = actorOrganizationId(actor)
            return Effect.gen(function* () {
                const userName =
                    typeof body.userName === 'string'
                        ? body.userName.trim().toLowerCase()
                        : ''
                if (userName === '') {
                    return yield* new ScimInvalid({
                        reason: 'a SCIM user needs a userName',
                        scimType: 'invalidValue',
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
                            externalId,
                            organizationId
                        )
                    if (existing !== null) {
                        const local = yield* repository.localUser(
                            existing.userId
                        )
                        return toScimUserResource(
                            existing,
                            localView(existing, local)
                        )
                    }
                }
                const existingName =
                    yield* repository.findUserMappingByUserName(
                        userName,
                        organizationId
                    )
                if (existingName !== null) {
                    return yield* new ScimConflict({
                        reason: `SCIM user "${userName}" is already provisioned`,
                    })
                }

                const email = emailFromScimUser(body) ?? userName
                const requestedRole = roleFromScimUser(body)
                let role = 'user'
                if (organizationId !== null) {
                    // A tenant token cannot mint platform roles; organization roles
                    // come from group bindings, not the user payload.
                    if (requestedRole !== undefined) {
                        return yield* new ScimInvalid({
                            reason: `"${requestedRole}" is not assignable by an organization SCIM token`,
                            scimType: 'invalidValue',
                        })
                    }
                } else if (requestedRole !== undefined) {
                    const roleId =
                        yield* repository.platformRoleId(requestedRole)
                    if (roleId === null) {
                        return yield* new ScimInvalid({
                            reason: `"${requestedRole}" is not a platform role`,
                            scimType: 'invalidValue',
                        })
                    }
                    role = requestedRole
                }

                const core = yield* AuthCoreService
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
                    (cause) =>
                        isUniqueViolation(cause)
                            ? new ScimConflict({
                                  reason: `email "${email}" is already in use`,
                              })
                            : new ScimRepositoryFailure({ cause })
                )

                const mapping = yield* repository.insertUserMapping({
                    userId,
                    organizationId,
                    externalId,
                    userName,
                })
                if (organizationId !== null) {
                    yield* repository.ensureOrganizationMember(
                        organizationId,
                        userId
                    )
                }
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'scim-user-provisioned',
                    actorId: actor.createdBy ?? undefined,
                    targetId: userId,
                    detail: {
                        operation: 'create',
                        userName,
                        externalId,
                        organizationId,
                        tokenId: actor.tokenId,
                        tokenName: actor.tokenName,
                    },
                })
                const local = yield* repository.localUser(userId)
                return toScimUserResource(mapping, localView(mapping, local))
            })
        }

        patchUser(
            id: string,
            body: Record<string, unknown>,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['patchUser']> {
            const repository = this.repository
            const organizationId = actorOrganizationId(actor)
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls the deprovision helper on the service instance
            const self = this
            return Effect.gen(function* () {
                const mapping = yield* repository.findUserMapping(
                    id,
                    organizationId
                )
                if (mapping === null) return yield* new ScimNotFound({ id })
                const local = yield* repository.localUser(mapping.userId)
                const state = localView(mapping, local)
                const result = yield* scimTry(() =>
                    applyUserPatch(
                        {
                            active: mapping.active,
                            userName: mapping.userName,
                            externalId: mapping.externalId,
                            name: state.name,
                            email: state.email,
                        },
                        body
                    )
                )

                if (
                    result.changed.includes('externalId') &&
                    result.externalId !== null &&
                    result.externalId !== mapping.externalId
                ) {
                    const clash = yield* repository.findUserMappingByExternalId(
                        result.externalId,
                        organizationId
                    )
                    if (clash !== null && clash.id !== mapping.id) {
                        return yield* new ScimConflict({
                            reason: `externalId "${result.externalId}" is already in use`,
                        })
                    }
                }
                if (
                    result.changed.includes('userName') &&
                    result.userName !== mapping.userName
                ) {
                    const clash = yield* repository.findUserMappingByUserName(
                        result.userName,
                        organizationId
                    )
                    if (clash !== null && clash.id !== mapping.id) {
                        return yield* new ScimConflict({
                            reason: `userName "${result.userName}" is already in use`,
                        })
                    }
                }

                const mappingPatch: {
                    externalId?: string | null
                    userName?: string
                    active?: boolean
                } = {}
                if (result.changed.includes('externalId')) {
                    mappingPatch.externalId = result.externalId
                }
                if (result.changed.includes('userName')) {
                    mappingPatch.userName = result.userName
                }
                if (result.changed.includes('active')) {
                    mappingPatch.active = result.active
                }
                if (Object.keys(mappingPatch).length > 0) {
                    yield* repository.updateUserMapping(
                        id,
                        mappingPatch,
                        organizationId
                    )
                }

                const localPatch: {
                    name?: string
                    email?: string
                    banned?: boolean
                } = {}
                if (result.changed.includes('name')) {
                    localPatch.name = result.name
                }
                if (result.changed.includes('emails')) {
                    if (result.email !== null) localPatch.email = result.email
                } else if (
                    result.changed.includes('userName') &&
                    result.userName.includes('@')
                ) {
                    localPatch.email = result.userName
                }
                if (result.changed.includes('active')) {
                    localPatch.banned = !result.active
                }
                if (Object.keys(localPatch).length > 0) {
                    yield* repository.updateLocalUser(
                        mapping.userId,
                        localPatch
                    )
                }
                if (result.changed.includes('active') && !result.active) {
                    yield* self.deprovisionUser(mapping.userId, actor)
                }

                const updated = yield* repository.findUserMapping(
                    id,
                    organizationId
                )
                if (updated === null) return yield* new ScimNotFound({ id })
                const updatedLocal = yield* repository.localUser(updated.userId)
                const audit = yield* AuditService
                yield* audit.record({
                    action:
                        result.changed.includes('active') && !result.active
                            ? 'scim-user-deactivated'
                            : 'scim-user-provisioned',
                    actorId: actor.createdBy ?? undefined,
                    targetId: updated.userId,
                    detail: {
                        operation:
                            result.changed.includes('active') && !result.active
                                ? 'deactivate'
                                : result.changed.includes('active') &&
                                    result.active &&
                                    !mapping.active
                                  ? 'reactivate'
                                  : 'update',
                        changed: result.changed,
                        tokenId: actor.tokenId,
                        tokenName: actor.tokenName,
                    },
                })
                return toScimUserResource(
                    updated,
                    localView(updated, updatedLocal)
                )
            })
        }

        replaceUser(
            id: string,
            body: Record<string, unknown>,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['replaceUser']> {
            const repository = this.repository
            const organizationId = actorOrganizationId(actor)
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls the deprovision helper on the service instance
            const self = this
            return Effect.gen(function* () {
                const mapping = yield* repository.findUserMapping(
                    id,
                    organizationId
                )
                if (mapping === null) return yield* new ScimNotFound({ id })
                const userName =
                    typeof body.userName === 'string'
                        ? body.userName.trim().toLowerCase()
                        : ''
                if (userName === '') {
                    return yield* new ScimInvalid({
                        reason: 'a SCIM user needs a userName',
                        scimType: 'invalidValue',
                    })
                }
                if (
                    body.active !== undefined &&
                    typeof body.active !== 'boolean'
                ) {
                    return yield* new ScimInvalid({
                        reason: 'active must be a boolean',
                        scimType: 'invalidValue',
                    })
                }
                const active =
                    typeof body.active === 'boolean' ? body.active : true
                const externalId =
                    typeof body.externalId === 'string' &&
                    body.externalId !== ''
                        ? body.externalId
                        : null

                if (externalId !== null && externalId !== mapping.externalId) {
                    const clash = yield* repository.findUserMappingByExternalId(
                        externalId,
                        organizationId
                    )
                    if (clash !== null && clash.id !== mapping.id) {
                        return yield* new ScimConflict({
                            reason: `externalId "${externalId}" is already in use`,
                        })
                    }
                }
                if (userName !== mapping.userName) {
                    const clash = yield* repository.findUserMappingByUserName(
                        userName,
                        organizationId
                    )
                    if (clash !== null && clash.id !== mapping.id) {
                        return yield* new ScimConflict({
                            reason: `userName "${userName}" is already in use`,
                        })
                    }
                }

                const existingLocal = yield* repository.localUser(
                    mapping.userId
                )
                const name = displayNameFromScimUser(body, userName)
                const email =
                    emailFromScimUser(body) ??
                    (userName.includes('@') ? userName : null) ??
                    existingLocal?.email ??
                    mapping.userName
                yield* repository.updateUserMapping(
                    id,
                    { userName, externalId, active },
                    organizationId
                )
                yield* repository.updateLocalUser(mapping.userId, {
                    name,
                    email,
                    banned: !active,
                })
                if (!active) {
                    yield* self.deprovisionUser(mapping.userId, actor)
                }
                const updated = yield* repository.findUserMapping(
                    id,
                    organizationId
                )
                if (updated === null) return yield* new ScimNotFound({ id })
                const updatedLocal = yield* repository.localUser(updated.userId)
                const audit = yield* AuditService
                yield* audit.record({
                    action: active
                        ? 'scim-user-provisioned'
                        : 'scim-user-deactivated',
                    actorId: actor.createdBy ?? undefined,
                    targetId: updated.userId,
                    detail: {
                        operation: 'replace',
                        userName,
                        externalId,
                        tokenId: actor.tokenId,
                        tokenName: actor.tokenName,
                    },
                })
                return toScimUserResource(
                    updated,
                    localView(updated, updatedLocal)
                )
            })
        }

        deleteUser(
            id: string,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['deleteUser']> {
            const repository = this.repository
            const organizationId = actorOrganizationId(actor)
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls the deprovision helper on the service instance
            const self = this
            return Effect.gen(function* () {
                const mapping = yield* repository.findUserMapping(
                    id,
                    organizationId
                )
                if (mapping === null) return yield* new ScimNotFound({ id })
                // Idempotent: re-deleting an already inactive mapping still ends any
                // credential/binding that may have been recreated.
                yield* repository.updateUserMapping(
                    id,
                    { active: false },
                    organizationId
                )
                yield* repository.updateLocalUser(mapping.userId, {
                    banned: true,
                })
                yield* self.deprovisionUser(mapping.userId, actor)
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
            query: ScimListQuery,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['listGroups']> {
            const repository = this.repository
            const organizationId = actorOrganizationId(actor)
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls helpers on the service instance
            const self = this
            return Effect.gen(function* () {
                const filter = yield* parseFilterForList(query.filter, 'Group')
                const matches =
                    filter === undefined ? undefined : compileScimFilter(filter)
                // ponytail: same tenant-scoped in-memory filter as listUsers; push into SQL when needed.
                const rows = yield* repository.listGroups(organizationId)
                const page = normalizeScimPage(query)
                const pageRows: ScimGroupRecord[] = []
                let total = 0
                for (const row of rows) {
                    if (
                        matches !== undefined &&
                        !matches(groupFilterAttributes(row))
                    ) {
                        continue
                    }
                    total += 1
                    if (total > page.offset && pageRows.length < page.count) {
                        pageRows.push(row)
                    }
                }
                const resources = yield* Effect.forEach(pageRows, (row) =>
                    self.renderGroup(row)
                )
                return {
                    schemas: [SCIM_LIST_SCHEMA] as const,
                    totalResults: total,
                    startIndex: page.startIndex,
                    itemsPerPage: resources.length,
                    Resources: resources,
                }
            })
        }

        getGroup(
            id: string,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['getGroup']> {
            const repository = this.repository
            const organizationId = actorOrganizationId(actor)
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls helpers on the service instance
            const self = this
            return Effect.gen(function* () {
                const row = yield* repository.findGroup(id, organizationId)
                if (row === null) return yield* new ScimNotFound({ id })
                return yield* self.renderGroup(row)
            })
        }

        createGroup(
            body: Record<string, unknown>,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['createGroup']> {
            const repository = this.repository
            const organizationId = actorOrganizationId(actor)
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls helpers on the service instance
            const self = this
            return Effect.gen(function* () {
                const displayName =
                    typeof body.displayName === 'string'
                        ? body.displayName.trim()
                        : ''
                if (displayName === '') {
                    return yield* new ScimInvalid({
                        reason: 'a SCIM group needs a displayName',
                        scimType: 'invalidValue',
                    })
                }
                const externalId =
                    typeof body.externalId === 'string' &&
                    body.externalId !== ''
                        ? body.externalId
                        : null
                if (externalId !== null) {
                    const existing = yield* repository.findGroupByExternalId(
                        externalId,
                        organizationId
                    )
                    if (existing !== null)
                        return yield* self.renderGroup(existing)
                }
                const requested = yield* scimTry(
                    () => requestedGroupRole(body, displayName),
                    'invalidValue'
                )
                const role = yield* validateGroupRole(
                    requested,
                    organizationId !== null,
                    repository
                )
                const members = yield* self.localMemberIds(
                    memberIds(body),
                    actor
                )
                const created = yield* repository.insertGroup({
                    displayName,
                    externalId,
                    role,
                    members,
                    organizationId,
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
                        organizationId,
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
            const organizationId = actorOrganizationId(actor)
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls helpers on the service instance
            const self = this
            return Effect.gen(function* () {
                const existing = yield* repository.findGroup(id, organizationId)
                if (existing === null) return yield* new ScimNotFound({ id })
                const patch = yield* self.applyGroupPatch(existing, body, actor)

                if (
                    patch.changed.includes('externalId') &&
                    patch.externalId !== null &&
                    patch.externalId !== existing.externalId
                ) {
                    const clash = yield* repository.findGroupByExternalId(
                        patch.externalId,
                        organizationId
                    )
                    if (clash !== null && clash.id !== existing.id) {
                        return yield* new ScimConflict({
                            reason: `externalId "${patch.externalId}" is already in use`,
                        })
                    }
                }
                if (patch.changed.includes('role')) {
                    yield* validateGroupRole(
                        patch.role,
                        existing.organizationId !== null,
                        repository
                    )
                }
                const updated = yield* repository.updateGroup(
                    id,
                    {
                        displayName: patch.displayName,
                        externalId: patch.externalId,
                        role: patch.role,
                        members: patch.members,
                    },
                    organizationId
                )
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
                        organizationId,
                        changed: patch.changed,
                        tokenId: actor.tokenId,
                        tokenName: actor.tokenName,
                    },
                })
                return yield* self.renderGroup(updated)
            })
        }

        replaceGroup(
            id: string,
            body: Record<string, unknown>,
            actor: ScimActor
        ): ReturnType<ScimServiceShape['replaceGroup']> {
            const repository = this.repository
            const organizationId = actorOrganizationId(actor)
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls helpers on the service instance
            const self = this
            return Effect.gen(function* () {
                const existing = yield* repository.findGroup(id, organizationId)
                if (existing === null) return yield* new ScimNotFound({ id })
                const displayName =
                    typeof body.displayName === 'string'
                        ? body.displayName.trim()
                        : ''
                if (displayName === '') {
                    return yield* new ScimInvalid({
                        reason: 'a SCIM group needs a displayName',
                        scimType: 'invalidValue',
                    })
                }
                const externalId =
                    typeof body.externalId === 'string' &&
                    body.externalId !== ''
                        ? body.externalId
                        : null
                if (externalId !== null && externalId !== existing.externalId) {
                    const clash = yield* repository.findGroupByExternalId(
                        externalId,
                        organizationId
                    )
                    if (clash !== null && clash.id !== existing.id) {
                        return yield* new ScimConflict({
                            reason: `externalId "${externalId}" is already in use`,
                        })
                    }
                }
                const requested = yield* scimTry(
                    () => requestedGroupRole(body, displayName),
                    'invalidValue'
                )
                const role = yield* validateGroupRole(
                    requested,
                    existing.organizationId !== null,
                    repository
                )
                const members = yield* self.localMemberIds(
                    memberIds(body),
                    actor
                )
                const updated = yield* repository.updateGroup(
                    id,
                    { displayName, externalId, role, members },
                    organizationId
                )
                if (updated === null) return yield* new ScimNotFound({ id })
                yield* self.syncGroupGrants(updated, actor)
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'scim-group-synced',
                    actorId: actor.createdBy ?? undefined,
                    targetId: updated.id,
                    detail: {
                        operation: 'replace',
                        displayName: updated.displayName,
                        role: updated.role,
                        members: updated.members.length,
                        organizationId,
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
            const organizationId = actorOrganizationId(actor)
            return Effect.gen(function* () {
                const existing = yield* repository.findGroup(id, organizationId)
                if (existing === null) return yield* new ScimNotFound({ id })
                yield* repository.revokeGroupGrantsExcept(id, [])
                if (existing.organizationId !== null) {
                    yield* repository.revokeGroupRoleBindings(
                        id,
                        existing.organizationId
                    )
                }
                const deleted = yield* repository.deleteGroup(
                    id,
                    organizationId
                )
                if (!deleted) return yield* new ScimNotFound({ id })
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'scim-group-synced',
                    actorId: actor.createdBy ?? undefined,
                    targetId: id,
                    detail: {
                        operation: 'delete',
                        displayName: existing.displayName,
                        organizationId,
                        tokenId: actor.tokenId,
                        tokenName: actor.tokenName,
                    },
                })
            })
        }

        listGroupsForAdmin(filters?: {
            readonly organizationId?: string | undefined
        }): ReturnType<ScimServiceShape['listGroupsForAdmin']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:read')) {
                    return yield* new ScimForbidden({
                        reason: 'actor lacks settings:read',
                    })
                }
                const rows = yield* repository.listAllGroups(
                    filters?.organizationId
                )
                return rows.map(toAdminGroupView)
            })
        }

        setGroupRole(
            id: string,
            role: string | null
        ): ReturnType<ScimServiceShape['setGroupRole']> {
            const repository = this.repository
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls helpers on the service instance
            const self = this
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!roleHasPermission(actor.role, 'settings:manage')) {
                    return yield* new ScimForbidden({
                        reason: 'actor lacks settings:manage',
                    })
                }
                const existing = yield* repository.findGroupById(id)
                if (existing === null) return yield* new ScimNotFound({ id })
                const requested =
                    role === null || role.trim() === '' ? null : role.trim()
                let validated: string | null = null
                if (requested !== null) {
                    if (existing.organizationId !== null) {
                        if (!isOrganizationRole(requested)) {
                            return yield* new ScimInvalid({
                                reason: `"${requested}" is not an organization role`,
                                scimType: 'invalidValue',
                            })
                        }
                    } else {
                        const roles = yield* RoleService
                        const platformRole =
                            yield* roles.platformRole(requested)
                        if (platformRole === null) {
                            return yield* new ScimInvalid({
                                reason: `"${requested}" is not a platform role`,
                                scimType: 'invalidValue',
                            })
                        }
                    }
                    validated = requested
                }
                const updated = yield* repository.updateGroup(
                    id,
                    { role: validated },
                    existing.organizationId
                )
                if (updated === null) return yield* new ScimNotFound({ id })
                yield* self.syncGroupGrants(updated, {
                    tokenId: 'admin-console',
                    tokenName: 'settings:admin',
                    createdBy: actor.userId,
                    organizationId: existing.organizationId,
                })
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'scim-group-synced',
                    actorId: actor.userId,
                    targetId: updated.id,
                    detail: {
                        operation: 'admin-set-role',
                        displayName: updated.displayName,
                        previousRole: existing.role,
                        role: updated.role,
                        organizationId: updated.organizationId,
                        scope:
                            existing.organizationId === null
                                ? 'platform'
                                : 'organization',
                    },
                })
                return toAdminGroupView(updated)
            })
        }

        private deprovisionUser(
            userId: string,
            actor: ScimActor
        ): Effect.Effect<void, ScimRepositoryFailure, DatabasePort> {
            const repository = this.repository
            return Effect.gen(function* () {
                yield* repository.revokeUserGrants(userId)
                // Deletion is deactivation plus a hard credential cut: sessions, API keys and second factors go.
                yield* repository.revokeUserCredentials(userId)
                yield* repository.revokeUserOrganizationAccess(
                    userId,
                    actorOrganizationId(actor)
                )
            })
        }

        /** Convert SCIM member ids (the mapping id) to local user ids. An unknown member fails the write. */
        private localMemberIds(
            ids: readonly string[],
            actor: ScimActor
        ): Effect.Effect<
            string[],
            ScimInvalid | ScimRepositoryFailure,
            DatabasePort
        > {
            const repository = this.repository
            const organizationId = actorOrganizationId(actor)
            return Effect.gen(function* () {
                const resolved: string[] = []
                for (const id of ids) {
                    const mapping = yield* repository.findUserMapping(
                        id,
                        organizationId
                    )
                    if (mapping === null) {
                        return yield* new ScimInvalid({
                            reason: `SCIM group member "${id}" is not a provisioned user`,
                            scimType: 'invalidValue',
                        })
                    }
                    if (!resolved.includes(mapping.userId))
                        resolved.push(mapping.userId)
                }
                return resolved
            })
        }

        private applyGroupPatch(
            existing: ScimGroupRecord,
            body: Record<string, unknown>,
            actor: ScimActor
        ): Effect.Effect<
            {
                readonly displayName: string
                readonly externalId: string | null
                readonly role: string | null
                readonly members: string[]
                readonly changed: readonly string[]
            },
            ScimInvalid | ScimRepositoryFailure,
            DatabasePort
        > {
            const repository = this.repository
            // eslint-disable-next-line @typescript-eslint/no-this-alias -- the generator body calls helpers on the service instance
            const self = this
            const organizationId = actorOrganizationId(actor)
            return Effect.gen(function* () {
                const operations = yield* scimTry(() =>
                    validatePatchRequest(body)
                )
                let displayName = existing.displayName
                let externalId = existing.externalId
                let role = existing.role
                let members: string[] = [...existing.members]
                const changed: string[] = []
                const touch = (key: string): void => {
                    if (!changed.includes(key)) changed.push(key)
                }

                for (const rawOperation of operations) {
                    let pending: ScimPatchOperation[] = [rawOperation]
                    if (rawOperation.path === undefined) {
                        const record = rawOperation.value as Record<
                            string,
                            unknown
                        >
                        pending = []
                        for (const [key, value] of Object.entries(record)) {
                            if (
                                ['schemas', 'id', 'meta'].includes(
                                    key.toLowerCase()
                                )
                            ) {
                                continue
                            }
                            pending.push({
                                op: rawOperation.op,
                                path: key,
                                value,
                            })
                        }
                    }
                    for (const operation of pending) {
                        const path = yield* scimTry(() =>
                            parseGroupPatchPath(operation.path ?? '')
                        )
                        const value = operation.value
                        if (path.kind === 'displayName') {
                            if (operation.op === 'remove') {
                                return yield* new ScimInvalid({
                                    reason: 'displayName cannot be removed',
                                    scimType: 'invalidPath',
                                })
                            }
                            if (
                                typeof value !== 'string' ||
                                value.trim() === ''
                            ) {
                                return yield* new ScimInvalid({
                                    reason: 'displayName must be a non-empty string',
                                    scimType: 'invalidValue',
                                })
                            }
                            displayName = value.trim()
                            touch('displayName')
                        } else if (path.kind === 'externalId') {
                            if (operation.op === 'remove' || value === null) {
                                externalId = null
                            } else if (typeof value === 'string') {
                                externalId =
                                    value.trim() === '' ? null : value.trim()
                            } else {
                                return yield* new ScimInvalid({
                                    reason: 'externalId must be a string',
                                    scimType: 'invalidValue',
                                })
                            }
                            touch('externalId')
                        } else if (path.kind === 'role') {
                            role = yield* scimTry(() =>
                                groupPatchRoleValue(value, operation.op)
                            )
                            touch('role')
                        } else if (path.kind === 'members') {
                            if (operation.op === 'remove') {
                                if (value === undefined) {
                                    members = []
                                    touch('members')
                                } else {
                                    const ids = yield* scimTry(() =>
                                        memberIdsFromPatchValue(value, true)
                                    )
                                    if (ids.length === 0) {
                                        members = []
                                        touch('members')
                                    } else {
                                        for (const scimId of ids) {
                                            const mapping =
                                                yield* repository.findUserMapping(
                                                    scimId,
                                                    organizationId
                                                )
                                            if (mapping === null) {
                                                return yield* new ScimInvalid({
                                                    reason: `SCIM group member "${scimId}" was not found`,
                                                    scimType: 'noTarget',
                                                })
                                            }
                                            const index = members.indexOf(
                                                mapping.userId
                                            )
                                            if (index < 0) {
                                                return yield* new ScimInvalid({
                                                    reason: `SCIM group member "${scimId}" is not in this group`,
                                                    scimType: 'noTarget',
                                                })
                                            }
                                            members.splice(index, 1)
                                        }
                                        touch('members')
                                    }
                                }
                            } else {
                                const ids = yield* scimTry(() =>
                                    memberIdsFromPatchValue(value, true)
                                )
                                const localIds = yield* self.localMemberIds(
                                    ids,
                                    actor
                                )
                                if (operation.op === 'replace') {
                                    members = localIds
                                } else {
                                    for (const localId of localIds) {
                                        if (!members.includes(localId)) {
                                            members.push(localId)
                                        }
                                    }
                                }
                                touch('members')
                            }
                        } else if (path.kind === 'memberIndex') {
                            if (
                                !Number.isInteger(path.index) ||
                                path.index < 0 ||
                                path.index >= members.length
                            ) {
                                return yield* new ScimInvalid({
                                    reason: `SCIM group member index ${String(path.index)} does not exist`,
                                    scimType: 'noTarget',
                                })
                            }
                            if (operation.op === 'remove') {
                                members.splice(path.index, 1)
                            } else {
                                const ids = yield* scimTry(() =>
                                    memberIdsFromPatchValue(value, false)
                                )
                                if (ids.length !== 1) {
                                    return yield* new ScimInvalid({
                                        reason: 'a member index PATCH needs exactly one member',
                                        scimType: 'invalidValue',
                                    })
                                }
                                const localIds = yield* self.localMemberIds(
                                    ids,
                                    actor
                                )
                                const localId = localIds[0]
                                if (localId === undefined) {
                                    return yield* new ScimInvalid({
                                        reason: 'SCIM group member could not be resolved',
                                        scimType: 'invalidValue',
                                    })
                                }
                                if (operation.op === 'replace') {
                                    members[path.index] = localId
                                } else {
                                    members.splice(path.index, 0, localId)
                                }
                            }
                            touch('members')
                        } else {
                            // memberFilter
                            const matchedIndices: number[] = []
                            for (let i = 0; i < members.length; i += 1) {
                                const localId = members[i]
                                if (localId === undefined) continue
                                const mapping =
                                    yield* repository.findUserMappingByUserId(
                                        localId,
                                        existing.organizationId
                                    )
                                if (mapping === null) continue
                                const attributes: ScimFilterAttributes = {
                                    value: mapping.id,
                                    id: mapping.id,
                                    display: mapping.userName,
                                }
                                if (
                                    evaluateScimFilter(path.filter, attributes)
                                ) {
                                    matchedIndices.push(i)
                                }
                            }
                            if (matchedIndices.length === 0) {
                                return yield* new ScimInvalid({
                                    reason: 'no SCIM group member matched the path filter',
                                    scimType: 'noTarget',
                                })
                            }
                            if (operation.op === 'remove') {
                                for (const index of [...matchedIndices].sort(
                                    (a, b) => b - a
                                )) {
                                    members.splice(index, 1)
                                }
                            } else if (operation.op === 'add') {
                                const ids = yield* scimTry(() =>
                                    memberIdsFromPatchValue(value, false)
                                )
                                const localIds = yield* self.localMemberIds(
                                    ids,
                                    actor
                                )
                                for (const localId of localIds) {
                                    if (!members.includes(localId)) {
                                        members.push(localId)
                                    }
                                }
                            } else {
                                const ids = yield* scimTry(() =>
                                    memberIdsFromPatchValue(value, false)
                                )
                                const localIds = yield* self.localMemberIds(
                                    ids,
                                    actor
                                )
                                const first = matchedIndices[0] ?? 0
                                for (const index of [...matchedIndices].sort(
                                    (a, b) => b - a
                                )) {
                                    members.splice(index, 1)
                                }
                                const unique = localIds.filter(
                                    (localId, index) =>
                                        localIds.indexOf(localId) === index &&
                                        !members.includes(localId)
                                )
                                members.splice(first, 0, ...unique)
                            }
                            touch('members')
                        }
                    }
                }
                return {
                    displayName,
                    externalId,
                    role,
                    members,
                    changed,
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
                        .findUserMappingByUserId(userId, group.organizationId)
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

        /** Sync group role grants to organization bindings or the legacy platform authz bridge. */
        private syncGroupGrants(
            group: ScimGroupRecord,
            actor: ScimActor
        ): Effect.Effect<
            void,
            ScimRepositoryFailure | ScimConflict,
            DatabasePort
        > {
            const repository = this.repository
            return Effect.gen(function* () {
                if (group.organizationId !== null) {
                    // Organization-scoped groups grant an organization role to the
                    // group subject through organization_role_binding, never the
                    // platform authz bridge.
                    yield* repository.revokeGroupGrantsExcept(group.id, [])
                    yield* repository.syncGroupRoleBinding(group)
                    return
                }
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
