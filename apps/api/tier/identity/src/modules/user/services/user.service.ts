import { hashPassword } from 'better-auth/crypto'
import { Context, Effect } from 'effect'

import { CurrentActor, type Ambient } from '@n0safe-labs/effect-core'

import type { UserListInput } from '@deployer/identity-contracts/modules/user/list'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actionHash } from '@identity/core/utils/action-hash'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'
import type { ApiKeyRow } from '@identity/modules/api-key/api-key.repository'
import { ApiKeyService } from '@identity/modules/api-key/api-key.service'
import type { ApprovalRepository } from '@identity/modules/approval/approval.repository'
import { ApprovalService } from '@identity/modules/approval/approval.service'
import { AuditService } from '@identity/modules/audit/audit.service'
import type { PushSubscription } from '@identity/modules/push/domain/push.types'
import { PushService } from '@identity/modules/push/services/push.service'
import { RoleService } from '@identity/modules/role/role.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import {
    EmailTaken,
    UserConflict,
    UserForbidden,
    UserInvalid,
    UserNotFound,
    type UserDomainFailure,
} from '../domain/user.errors'
import { userRules } from '../domain/user.rules'
import { UserRepository } from '../repositories/user.repository'

import { GrantsService } from './grants.service'
import { rule } from './user.service.utils'

import type {
    NewUser,
    OwnedResourceCounts,
    SelfExportData,
    User,
    UserPatch,
    UserSessionRow,
} from '../domain/user.types'
import type { UserPage } from '../repositories/user.repository.types'
import type { UserRepositoryFailure } from '../user.failures'

/** What a user use case can fail with: its own refusals, or the database. */
export type UserFailure = UserDomainFailure | UserRepositoryFailure

/** Everything a DSAR export needs from identity, safe fields only. */
export type UserDsarSubject = {
    readonly account: User
    readonly sessions: UserSessionRow[]
    readonly apiKeys: ApiKeyRow[]
    readonly pushSubscriptions: PushSubscription[]
}

/** What a self-delete may acknowledge. Omitting it keeps the safe refusal for owned work. */
export type SelfDeleteInput = {
    readonly acknowledgeOwnedResources?: boolean
}

/** What an anonymisation actually removed, per credential kind. */
export type UserAnonymizeResult = {
    readonly sessions: number
    readonly apiKeys: number
    readonly passkeys: number
    readonly memberships: number
}

/**
 * Every method leaves only the ambient requirements open (`CurrentActor`, `Correlation`) plus the
 * collaborators it actually yields (`UserRepository`, `GrantsService`, …): who is acting comes from
 * the request boundary, never from a parameter.
 */
export type UserServiceShape = {
    readonly list: (
        query: UserListInput
    ) => Effect.Effect<
        UserPage,
        UserFailure,
        Ambient | UserRepository | DatabasePort
    >
    readonly count: (
        filter: NonNullable<UserListInput['filter']>
    ) => Effect.Effect<
        number,
        UserFailure,
        Ambient | UserRepository | DatabasePort
    >
    /** Delete the caller's own account (`AUTH-032`): step-up, last-admin guard, owned-resource refusal, then cascade. */
    readonly deleteSelf: (
        input?: SelfDeleteInput
    ) => Effect.Effect<
        void,
        UserFailure,
        Ambient | UserRepository | DatabasePort | StepUpService | AuditService
    >
    /** The caller's own data (`AUTH-032`). Scoped by the session; no capability involved. */
    readonly exportSelf: () => Effect.Effect<
        SelfExportData & { readonly exportedAt: Date; readonly user: User },
        UserFailure,
        Ambient | UserRepository | DatabasePort
    >
    /** How much work a self-delete would cascade away. Scoped to the session; no id. */
    readonly ownedResourcesSelf: () => Effect.Effect<
        OwnedResourceCounts,
        UserFailure,
        Ambient | UserRepository | DatabasePort
    >
    readonly findById: (
        id: string
    ) => Effect.Effect<
        User | null,
        UserFailure,
        Ambient | UserRepository | DatabasePort
    >
    /** DSAR admin read: account, sessions, keys and devices for one subject. */
    readonly dsarSubject: (
        id: string
    ) => Effect.Effect<
        UserDsarSubject,
        UserFailure,
        Ambient | UserRepository | DatabasePort | ApiKeyService | PushService
    >
    /** DSAR erasure: anonymise PII, remove credentials, keep the user id. */
    readonly anonymize: (
        id: string,
        reason: string
    ) => Effect.Effect<
        UserAnonymizeResult,
        UserFailure,
        Ambient | UserRepository | DatabasePort | AuditService
    >
    readonly checkEmail: (
        email: string
    ) => Effect.Effect<
        boolean,
        UserFailure,
        Ambient | UserRepository | DatabasePort
    >
    readonly create: (
        input: NewUser
    ) => Effect.Effect<
        User,
        UserFailure,
        | Ambient
        | UserRepository
        | DatabasePort
        | RoleService
        | GrantsService
        | AuditService
        | StepUpService
    >
    readonly update: (
        id: string,
        patch: UserPatch,
        raw: Record<string, unknown>
    ) => Effect.Effect<
        User,
        UserFailure,
        | Ambient
        | UserRepository
        | DatabasePort
        | StepUpService
        | RoleService
        | GrantsService
        | AuditService
    >
    readonly setBanned: (
        id: string,
        banned: boolean
    ) => Effect.Effect<
        User,
        UserFailure,
        Ambient | UserRepository | DatabasePort | StepUpService | AuditService
    >
    readonly setRole: (
        id: string,
        role: NonNullable<User['role']>
    ) => Effect.Effect<
        User,
        UserFailure,
        | Ambient
        | UserRepository
        | DatabasePort
        | StepUpService
        | RoleService
        | GrantsService
        | AuditService
    >
    /** Every session a user holds (`session:list`). */
    readonly listSessions: (
        id: string
    ) => Effect.Effect<
        UserSessionRow[],
        UserFailure,
        Ambient | UserRepository | DatabasePort
    >
    /** End ONE session (`session:revoke`), with a passkey proof. */
    readonly revokeSession: (
        id: string,
        sessionId: string
    ) => Effect.Effect<
        void,
        UserFailure,
        Ambient | UserRepository | DatabasePort | StepUpService | AuditService
    >
    /** Set a temporary password (`AUTH-015`) and end every session it would otherwise leave alive. */
    readonly setPassword: (
        id: string,
        password: string
    ) => Effect.Effect<
        void,
        UserFailure,
        Ambient | UserRepository | DatabasePort | StepUpService | AuditService
    >
    readonly revokeSessions: (
        id: string
    ) => Effect.Effect<
        void,
        UserFailure,
        Ambient | UserRepository | DatabasePort | StepUpService | AuditService
    >
    readonly delete: (id: string) => Effect.Effect<
        void,
        UserFailure,
        | Ambient
        | UserRepository
        | DatabasePort
        | StepUpService
        | AuditService
        | ApprovalService
        // `ApprovalService.require` reads the ledger through its repository, so the caller supplies it too.
        | ApprovalRepository
    >
}

const actingUser = Effect.gen(function* () {
    return actorFromCurrent(yield* CurrentActor)
})

/**
 * The User domain's rules, composed as Effects.
 *
 * Rules stay synchronous and are lifted with `rule`; database work is an Effect from the
 * repository. Each refusal is its own tagged `DomainError`, which the boundary maps by kind; a
 * repository failure is left unmapped on purpose.
 *
 * Tag and implementation together: the tag is the contract, `live` the one implementation. Every
 * use case below IS the logic: the repository and the only role writer are yielded where they are
 * used, so the requirement channel names what that operation needs.
 */
export class UserService extends Context.Service<
    UserService,
    UserServiceShape
>()('identity/UserService') {
    static readonly live = class UserServiceImpl implements UserServiceShape {
        /**
         * Refuse to remove the last usable owner (`SEC-081`).
         *
         * The count is read at the moment of the write, and a banned target is skipped: banning an already-banned account
         * (or deleting one) removes no usable owner. Everything else that leaves the `superAdmin` role goes through here.
         */
        private assertOwnerRemains(
            target: User
        ): Effect.Effect<void, UserFailure, UserRepository | DatabasePort> {
            return Effect.gen(function* () {
                if (target.role !== 'superAdmin' || target.banned === true)
                    return
                const users = yield* UserRepository
                const remaining = yield* users.countActiveByRole('superAdmin')
                yield* rule(() => {
                    userRules.assertOwnerRemains(target.role, remaining)
                })
            })
        }

        list(query: UserListInput): ReturnType<UserServiceShape['list']> {
            return Effect.gen(function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertCanAdminister(actor)
                })
                const users = yield* UserRepository
                return yield* users.list(query)
            })
        }

        count(
            filter: NonNullable<UserListInput['filter']>
        ): ReturnType<UserServiceShape['count']> {
            return Effect.gen(function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertCanAdminister(actor)
                })
                const users = yield* UserRepository
                return yield* users.count(filter)
            })
        }

        deleteSelf(
            input: SelfDeleteInput = {}
        ): ReturnType<UserServiceShape['deleteSelf']> {
            return Effect.gen({ self: this }, function* () {
                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new UserForbidden({
                                reason: 'step-up required: verify with a passkey and retry',
                            })
                    )
                )

                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* new UserForbidden({
                        reason: 'only a signed-in account can delete itself',
                    })
                }

                const users = yield* UserRepository
                const self = yield* users.findById(actor.id)
                if (self === null)
                    return yield* new UserNotFound({ id: actor.id })

                // Deleting the last usable super admin is a lockout, not a lifecycle action.
                yield* this.assertOwnerRemains(self)

                // Deletion cascades through what this account owns. Refuse with the counts until
                // the caller explicitly accepts it; this is a refusal, not a transfer workflow.
                const owned = yield* users.countOwnedResources(actor.id)
                if (
                    owned.total > 0 &&
                    input.acknowledgeOwnedResources !== true
                ) {
                    return yield* new UserConflict({
                        reason: `deleting this account also removes ${String(owned.total)} owned groups, projects, environments, variables or templates`,
                        ownedResources: owned,
                    })
                }

                // Credentials first: the sessions and keys are cascaded by the row, but revoking makes the window explicit.
                yield* users.revokeCredentials(actor.id)
                yield* users.delete(actor.id)

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'user-deleted',
                    actorId: actor.id,
                    targetId: actor.id,
                    detail: {
                        self: true,
                        role: self.role ?? 'user',
                        ...(owned.total === 0 ? {} : { ownedResources: owned }),
                    },
                })
            })
        }

        exportSelf(): ReturnType<UserServiceShape['exportSelf']> {
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                // A system actor has no "own data"; answering would mean picking someone else's.
                if (actor.kind !== 'user') {
                    return yield* new UserForbidden({
                        reason: 'only a signed-in account can export its data',
                    })
                }

                const users = yield* UserRepository
                const self = yield* users.findById(actor.id)
                if (self === null)
                    return yield* new UserNotFound({ id: actor.id })

                const data = yield* users.exportFor(actor.id)
                return { exportedAt: new Date(), user: self, ...data }
            })
        }

        ownedResourcesSelf(): ReturnType<
            UserServiceShape['ownedResourcesSelf']
        > {
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* new UserForbidden({
                        reason: 'only a signed-in account has owned resources',
                    })
                }
                const users = yield* UserRepository
                return yield* users.countOwnedResources(actor.id)
            })
        }

        findById(id: string): ReturnType<UserServiceShape['findById']> {
            return Effect.gen(function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertSelfOrAdmin(actor, id)
                })
                const users = yield* UserRepository
                return yield* users.findById(id)
            })
        }

        dsarSubject(id: string): ReturnType<UserServiceShape['dsarSubject']> {
            return Effect.gen(function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertCanAdminister(actor)
                })

                const users = yield* UserRepository
                const account = yield* users.findById(id)
                if (account === null) return yield* new UserNotFound({ id })
                yield* rule(() => {
                    userRules.assertOutranks(actor, account.role)
                })

                const sessions = yield* users.listSessions(id)
                const apiKeys = yield* ApiKeyService
                const push = yield* PushService
                return {
                    account,
                    sessions,
                    apiKeys: yield* apiKeys.dsarListForUser(id).pipe(
                        Effect.mapError(
                            () =>
                                new UserConflict({
                                    reason: 'could not read the account API keys',
                                })
                        )
                    ),
                    pushSubscriptions: yield* push.dsarListForUser(id).pipe(
                        Effect.mapError(
                            () =>
                                new UserConflict({
                                    reason: 'could not read the account notification devices',
                                })
                        )
                    ),
                }
            })
        }

        anonymize(
            id: string,
            reason: string
        ): ReturnType<UserServiceShape['anonymize']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertCanAdminister(actor)
                    userRules.assertNotSelfDestruct(actor, id, 'anonymise')
                })

                const users = yield* UserRepository
                const current = yield* users.findById(id)
                if (current === null) return yield* new UserNotFound({ id })
                yield* rule(() => {
                    userRules.assertOutranks(actor, current.role)
                })
                // Anonymising the last active super admin would lock the platform
                // out just as surely as deleting it.
                yield* this.assertOwnerRemains(current)

                const removed = yield* users.anonymize(id, {
                    name: 'Deleted user',
                    email: `deleted-${id}@invalid.example`,
                    image: null,
                })

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'user-updated',
                    actorId: actor.userId,
                    targetId: id,
                    detail: {
                        anonymized: true,
                        reason: reason.slice(0, 2000),
                        sessions: removed.sessions,
                        apiKeys: removed.apiKeys,
                        passkeys: removed.passkeys,
                        memberships: removed.memberships,
                    },
                })
                return removed
            })
        }

        checkEmail(email: string): ReturnType<UserServiceShape['checkEmail']> {
            return Effect.gen(function* () {
                const users = yield* UserRepository
                return yield* users.emailExists(userRules.normaliseEmail(email))
            })
        }

        create(input: NewUser): ReturnType<UserServiceShape['create']> {
            return Effect.gen(function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertCanAdminister(actor)
                    userRules.assertRoleIsAssignable(actor, input.role)
                })

                // Creating a PRIVILEGED account is a grant, not a profile edit: the same passkey proof that guards
                // `setRole` guards minting an admin. A default `user` account does not need one.
                if (input.role !== undefined && input.role !== 'user') {
                    const stepUp = yield* StepUpService
                    yield* stepUp.assertCritical().pipe(
                        Effect.mapError(
                            () =>
                                new UserForbidden({
                                    reason: 'step-up required: verify with a passkey and retry',
                                })
                        )
                    )
                }

                // The roles table is the source of truth for what exists; a name it does not know cannot be written into
                // `user.role` as a string nothing can interpret.
                if (input.role !== undefined) {
                    const roles = yield* RoleService
                    if (!(yield* roles.isKnownPlatformRole(input.role))) {
                        return yield* new UserInvalid({
                            reason: `"${input.role}" is not a platform role`,
                        })
                    }
                }

                const email = userRules.normaliseEmail(input.email)
                yield* rule(() => {
                    userRules.assertEmailIsUsable(email)
                    userRules.assertNameIsUsable(input.name)
                })

                const users = yield* UserRepository
                if (yield* users.emailExists(email))
                    return yield* new EmailTaken({ email })

                const created = yield* users.insert({
                    name: input.name.trim(),
                    email,
                    ...(input.image === undefined
                        ? {}
                        : { image: input.image }),
                })

                // The role is a grant, not a column written at insert: `Grants` owns the projection
                // (`AUTH-052`), including its rank rule and its audit row.
                let userCreated = created
                if (input.role !== undefined) {
                    const grants = yield* GrantsService
                    userCreated = yield* grants.assign(created.id, input.role)
                }

                // A user with a password is created with a `credential` account row; Better Auth verifies against it.
                const password = input.password
                if (password !== undefined && password.length > 0) {
                    const passwordHash = yield* Effect.promise(() =>
                        hashPassword(password)
                    )
                    yield* users.setPassword(created.id, passwordHash)
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'user-created',
                    actorId: actor.userId,
                    targetId: created.id,
                    detail: { role: userCreated.role ?? 'user' },
                })

                return userCreated
            })
        }

        update(
            id: string,
            patch: UserPatch,
            raw: Record<string, unknown>
        ): ReturnType<UserServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertNoAuditFields(raw)
                })

                const users = yield* UserRepository
                const current = yield* users.findById(id)
                if (current === null) return yield* new UserNotFound({ id })

                // An update that moves `role` or `banned` is the same critical action as `setRole`/`setBanned` reached
                // through the profile form; guarding only those two procedures would leave a second door open.
                // Changing the EMAIL is in the same class: whoever controls it can start a password reset and take the
                // account over, so it is a critical action even though the row it writes is only one column.
                const changesPrivilege =
                    (patch.role !== undefined && patch.role !== current.role) ||
                    (patch.banned !== undefined &&
                        patch.banned !== (current.banned ?? false)) ||
                    (patch.email !== undefined && patch.email !== current.email)
                if (changesPrivilege) {
                    const stepUp = yield* StepUpService
                    yield* stepUp.assertCritical().pipe(
                        Effect.mapError(
                            () =>
                                new UserForbidden({
                                    reason: 'step-up required: verify with a passkey and retry',
                                })
                        )
                    )
                }

                const isSelf = actor.userId === id
                yield* rule(() => {
                    userRules.assertSelfOrAdmin(actor, id)
                    if (!isSelf) userRules.assertOutranks(actor, current.role)
                    if (
                        patch.banned !== undefined &&
                        patch.banned !== (current.banned ?? false)
                    ) {
                        userRules.assertNotSelfDestruct(
                            actor,
                            id,
                            patch.banned ? 'ban' : 'unban'
                        )
                    }
                })

                if (patch.role !== undefined && patch.role !== current.role) {
                    yield* rule(() => {
                        userRules.assertRoleIsAssignable(actor, patch.role)
                    })
                }

                const next: UserPatch = isSelf
                    ? userRules.toSelfServicePatch(patch, current)
                    : { ...patch }

                if (next.name !== undefined) {
                    const name = next.name
                    yield* rule(() => {
                        userRules.assertNameIsUsable(name)
                    })
                    next.name = name.trim()
                }

                if (next.email !== undefined) {
                    const email = userRules.normaliseEmail(next.email)
                    yield* rule(() => {
                        userRules.assertEmailIsUsable(email)
                    })
                    if (yield* users.emailExists(email, id))
                        return yield* new EmailTaken({ email })
                    next.email = email
                }

                if (Object.keys(next).length === 0) return current

                // The profile form is the second door to a demotion or a ban, so the lock-out guard sits here too (`SEC-081`).
                if (
                    current.role === 'superAdmin' &&
                    ((next.role !== undefined && next.role !== 'superAdmin') ||
                        next.banned === true)
                ) {
                    yield* this.assertOwnerRemains(current)
                }

                // A role or a ban lives in the session as well as the row: end the credentials, or the change waits for
                // them to expire (AUTH-013). A self-service edit never reaches here with either field.
                const banChanged =
                    next.banned !== undefined &&
                    next.banned !== (current.banned ?? false)

                if (next.role !== undefined && next.role !== current.role) {
                    // The role is a grant (`AUTH-052`): `Grants` owns its rules, its passkey price, its
                    // last-owner guard and its transaction; the profile fields of this patch commit with it.
                    const role = next.role
                    const { role: _ignored, ...fields } = next
                    const grants = yield* GrantsService
                    const updated = yield* grants.assign(id, role, fields)

                    const audit = yield* AuditService
                    if (banChanged) {
                        yield* audit.record({
                            action: next.banned === true ? 'ban' : 'unban',
                            actorId: actor.userId,
                            targetId: id,
                        })
                    }
                    if (
                        next.email !== undefined &&
                        next.email !== current.email
                    ) {
                        yield* audit.record({
                            action: 'email-change',
                            actorId: actor.userId,
                            targetId: id,
                        })
                    }

                    return updated
                }

                // A role equal to the current one is not a write; drop it so no path outside `Grants` persists it.
                delete next.role

                const updated = banChanged
                    ? yield* users.applySecurityChange(id, next)
                    : yield* users.update(id, next)

                const audit = yield* AuditService
                const emailChanged =
                    next.email !== undefined && next.email !== current.email
                if (banChanged) {
                    yield* audit.record({
                        action: next.banned === true ? 'ban' : 'unban',
                        actorId: actor.userId,
                        targetId: id,
                    })
                }
                if (emailChanged) {
                    yield* audit.record({
                        action: 'email-change',
                        actorId: actor.userId,
                        targetId: id,
                    })
                }
                // A profile edit that touches neither the ban nor the address still mutated a row: name,
                // image, verification. Without this it was the one user write with no audit entry.
                if (!banChanged && !emailChanged) {
                    yield* audit.record({
                        action: 'user-updated',
                        actorId: actor.userId,
                        targetId: id,
                        detail: { fields: Object.keys(next) },
                    })
                }

                return updated
            })
        }

        setBanned(
            id: string,
            banned: boolean
        ): ReturnType<UserServiceShape['setBanned']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* actingUser
                // The capability is checked FIRST: asking a caller who will be refused for a passkey leaks that the action
                // exists and wastes a ceremony on nothing.
                yield* rule(() => {
                    userRules.assertCapability(
                        actor,
                        banned ? 'user:ban' : 'user:unban'
                    )
                    userRules.assertCanAdminister(actor)
                })

                const stepUp = yield* StepUpService
                // A ban ends credentials; it is a critical action, so it needs a fresh passkey proof (`AUTH-062`).
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new UserForbidden({
                                reason: 'step-up required: verify with a passkey and retry',
                            })
                    )
                )

                const users = yield* UserRepository
                const current = yield* users.findById(id)
                if (current === null) return yield* new UserNotFound({ id })

                yield* rule(() => {
                    userRules.assertNotSelfDestruct(
                        actor,
                        id,
                        banned ? 'ban' : 'unban'
                    )
                    userRules.assertOutranks(actor, current.role)
                })

                if ((current.banned ?? false) === banned) return current

                // A ban removes a usable owner; the last one cannot be banned (`SEC-081`).
                if (banned) yield* this.assertOwnerRemains(current)

                // Banning ends the credentials in the SAME transaction as the row; unbanning re-enables sign-in.
                const updated = yield* users.applySecurityChange(id, {
                    banned,
                })

                const audit = yield* AuditService
                yield* audit.record({
                    action: banned ? 'ban' : 'unban',
                    actorId: actor.userId,
                    targetId: id,
                })

                return updated
            })
        }

        setRole(
            id: string,
            role: NonNullable<User['role']>
        ): ReturnType<UserServiceShape['setRole']> {
            return Effect.gen(function* () {
                // `role` is a projection over the grant (`AUTH-052`): one service writes it, so this door and
                // the profile form cannot disagree about the rank rule, the passkey price or the transaction.
                const grants = yield* GrantsService
                return yield* grants.assign(id, role)
            })
        }

        listSessions(id: string): ReturnType<UserServiceShape['listSessions']> {
            return Effect.gen(function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertCapability(actor, 'session:list')
                })

                const users = yield* UserRepository
                const target = yield* users.findById(id)
                if (target === null) return yield* new UserNotFound({ id })

                // Seeing where SOMEONE ELSE is signed in follows the hierarchy. Your own sessions are your own business —
                // the same exception `findById` already makes.
                if (id !== actor.userId) {
                    yield* rule(() => {
                        userRules.assertOutranks(actor, target.role)
                    })
                }

                return yield* users.listSessions(id)
            })
        }

        revokeSession(
            id: string,
            sessionId: string
        ): ReturnType<UserServiceShape['revokeSession']> {
            return Effect.gen(function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertCapability(actor, 'session:revoke')
                })

                const users = yield* UserRepository
                const target = yield* users.findById(id)
                if (target === null) return yield* new UserNotFound({ id })

                if (id !== actor.userId) {
                    yield* rule(() => {
                        userRules.assertOutranks(actor, target.role)
                    })
                }

                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new UserForbidden({
                                reason: 'step-up required: verify with a passkey and retry',
                            })
                    )
                )

                const revoked = yield* users.revokeSession(id, sessionId)
                if (!revoked) {
                    return yield* new UserInvalid({
                        reason: 'that session no longer exists',
                    })
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'session-revoked',
                    actorId: actor.userId,
                    targetId: id,
                    detail: { sessionId },
                })
            })
        }

        setPassword(
            id: string,
            password: string
        ): ReturnType<UserServiceShape['setPassword']> {
            return Effect.gen(function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertCapability(actor, 'user:set-password')
                    userRules.assertCanAdminister(actor)
                })

                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new UserForbidden({
                                reason: 'step-up required: verify with a passkey and retry',
                            })
                    )
                )

                const users = yield* UserRepository
                const current = yield* users.findById(id)
                if (current === null) return yield* new UserNotFound({ id })

                yield* rule(() => {
                    userRules.assertOutranks(actor, current.role)
                })

                // Better Auth verifies against the `credential` account row; its own crypto produces the hash.
                const passwordHash = yield* Effect.promise(() =>
                    hashPassword(password)
                )
                // Password write, session/API-key deletion and authz_epoch bump are ONE
                // transaction: a password change that leaves a session or a live token is
                // not a change. The epoch bump is global (all users' live tokens stop
                // verifying within the resolver's epoch-cache TTL); the tradeoff is accepted.
                yield* users.setPasswordAndRevokeCredentials(id, passwordHash)

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'password-changed',
                    actorId: actor.userId,
                    targetId: id,
                })
            })
        }

        revokeSessions(
            id: string
        ): ReturnType<UserServiceShape['revokeSessions']> {
            return Effect.gen(function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertCapability(actor, 'session:delete')
                    userRules.assertCanAdminister(actor)
                })

                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new UserForbidden({
                                reason: 'step-up required: verify with a passkey and retry',
                            })
                    )
                )

                const users = yield* UserRepository
                const current = yield* users.findById(id)
                if (current === null) return yield* new UserNotFound({ id })

                yield* rule(() => {
                    userRules.assertOutranks(actor, current.role)
                })

                yield* users.revokeCredentials(id)

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'session-revoked',
                    actorId: actor.userId,
                    targetId: id,
                    detail: { all: true },
                })
            })
        }

        delete(id: string): ReturnType<UserServiceShape['delete']> {
            return Effect.gen({ self: this }, function* () {
                const actor = yield* actingUser
                yield* rule(() => {
                    userRules.assertCanAdminister(actor)
                })

                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new UserForbidden({
                                reason: 'step-up required: verify with a passkey and retry',
                            })
                    )
                )

                const users = yield* UserRepository
                const current = yield* users.findById(id)
                if (current === null) return yield* new UserNotFound({ id })

                yield* rule(() => {
                    userRules.assertNotSelfDestruct(actor, id, 'delete')
                    userRules.assertOutranks(actor, current.role)
                })

                // Deleting the last usable owner is a lockout (`SEC-081`), before any approval is consumed.
                yield* this.assertOwnerRemains(current)

                // A delete cascades through what this account owns. Refuse before approval and
                // before any credential is touched: a guard that runs after the write is not one.
                const owned = yield* users.countOwnedResources(id)
                if (owned.total > 0) {
                    return yield* new UserConflict({
                        reason: `transfer ownership of ${String(owned.total)} owned resources first`,
                        ownedResources: owned,
                    })
                }

                // Deleting an account destroys its data. Whoever holds `user:delete` (the danger bundle) may do it; anyone
                // else needs a second person's approval for THIS id, consumed atomically at the moment of the write.
                const approvals = yield* ApprovalService
                yield* approvals
                    .require('user:delete', actionHash('user.delete', id))
                    .pipe(
                        Effect.mapError(
                            (error) =>
                                new UserForbidden({
                                    reason:
                                        error._tag === 'ApprovalForbidden'
                                            ? 'approval required: ask another admin to approve this exact action'
                                            : 'the approval check failed',
                                })
                        )
                    )

                // Credentials first: the sessions and keys are cascaded by the row, but revoking makes the window explicit.
                yield* users.revokeCredentials(id)
                yield* users.delete(id)

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'user-deleted',
                    actorId: actor.userId,
                    targetId: id,
                    detail: { role: current.role ?? 'user' },
                })
            })
        }
    }
}
