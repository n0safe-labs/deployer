import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
    type Ambient,
} from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ApprovalForbidden } from '@identity/modules/approval/approval.errors'
import { ApprovalRepository } from '@identity/modules/approval/approval.repository'
import { ApprovalService } from '@identity/modules/approval/approval.service'
import { AuditService } from '@identity/modules/audit/audit.service'
import { OrganizationRepository } from '@identity/modules/organization/repositories/organization.repository'

import {
    ServiceAccountExpired,
    ServiceAccountForbidden,
    ServiceAccountInvalid,
    ServiceAccountNotFound,
    ServiceAccountRevoked,
} from './service-account.errors'
import {
    ServiceAccountRepository,
    type NewServiceAccountToken,
    type RotateServiceAccountTokenInput,
    type ServiceAccountMembershipRecord,
    type ServiceAccountRecord,
    type ServiceAccountTokenRecord,
} from './service-account.repository'
import { ServiceAccountService } from './service-account.service'

const ORG = 'org-1'
const OTHER_ORG = 'org-2'
const ACCOUNT = 'sa-1'
const OTHER_ACCOUNT = 'sa-2'
const TOKEN = 'tok-1'

type StoredToken = ServiceAccountTokenRecord & { readonly tokenHash: string }

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex')
}

function accountRecord(
    overrides: Partial<ServiceAccountRecord> = {}
): ServiceAccountRecord {
    const now = new Date()
    return {
        id: ACCOUNT,
        organizationId: ORG,
        name: 'existing-bot',
        description: 'CI deploy identity',
        role: 'viewer',
        status: 'active',
        createdBy: 'u-owner',
        expiresAt: null,
        revokedAt: null,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

class FakeServiceAccountRepository {
    accounts = new Map<string, ServiceAccountRecord>()
    memberships = new Map<string, ServiceAccountMembershipRecord[]>()
    tokens = new Map<string, StoredToken>()
    targets = new Set<string>()
    calls: string[] = []
    nextId = 1

    constructor() {
        const account = accountRecord()
        this.accounts.set(account.id, account)
        this.targets.add(`${ORG}:project:p-1`)
        this.targets.add(`${ORG}:group:g-1`)
        this.targets.add(`${ORG}:environment:e-1`)
    }

    seedToken(
        overrides: Partial<StoredToken> & { id?: string } = {}
    ): StoredToken {
        const now = new Date()
        const token: StoredToken = {
            id: TOKEN,
            serviceAccountId: ACCOUNT,
            name: null,
            tokenPrefix: 'dsa_oldprefi',
            role: 'viewer',
            expiresAt: new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000),
            rotatedFromId: null,
            rotatedToId: null,
            revokedAt: null,
            lastUsedAt: null,
            createdBy: 'u-owner',
            createdAt: now,
            tokenHash: sha256Hex('dsa_seeded_token_value'),
            ...overrides,
        }
        this.tokens.set(token.id, token)
        return token
    }

    private viewOf(token: StoredToken): ServiceAccountTokenRecord {
        const successor = [...this.tokens.values()].find(
            (candidate) => candidate.rotatedFromId === token.id
        )
        const { tokenHash: _hash, ...view } = token
        return { ...view, rotatedToId: successor?.id ?? null }
    }

    listAccounts(organizationId: string) {
        this.calls.push('listAccounts')
        return Effect.succeed(
            [...this.accounts.values()].filter(
                (account) => account.organizationId === organizationId
            )
        )
    }

    findAccount(organizationId: string, accountId: string) {
        this.calls.push('findAccount')
        const account = this.accounts.get(accountId)
        return Effect.succeed(
            account?.organizationId === organizationId ? account : null
        )
    }

    listMemberships(organizationId: string, accountId: string) {
        this.calls.push('listMemberships')
        const account = this.accounts.get(accountId)
        if (account?.organizationId !== organizationId)
            return Effect.succeed([])
        return Effect.succeed(this.memberships.get(accountId) ?? [])
    }

    listTokens(organizationId: string, accountId: string) {
        this.calls.push('listTokens')
        const account = this.accounts.get(accountId)
        if (account?.organizationId !== organizationId)
            return Effect.succeed([])
        return Effect.succeed(
            [...this.tokens.values()]
                .filter((token) => token.serviceAccountId === accountId)
                .map((token) => this.viewOf(token))
        )
    }

    findToken(organizationId: string, accountId: string, tokenId: string) {
        this.calls.push('findToken')
        const account = this.accounts.get(accountId)
        if (account?.organizationId !== organizationId)
            return Effect.succeed(null)
        const token = this.tokens.get(tokenId)
        if (token?.serviceAccountId !== accountId) return Effect.succeed(null)
        return Effect.succeed(this.viewOf(token))
    }

    insertAccount(input: {
        organizationId: string
        name: string
        description: string | null
        role: string
        createdBy: string | null
        expiresAt: Date | null
        memberships: readonly {
            scopeType: 'project' | 'group' | 'environment'
            scopeId: string
            role: string
        }[]
    }) {
        this.calls.push('insertAccount')
        const duplicate = [...this.accounts.values()].some(
            (account) =>
                account.organizationId === input.organizationId &&
                account.revokedAt === null &&
                account.name === input.name
        )
        if (duplicate) return Effect.succeed(null)
        const id = `sa-new-${String(this.nextId)}`
        this.nextId += 1
        const now = new Date()
        const account: ServiceAccountRecord = {
            id,
            organizationId: input.organizationId,
            name: input.name,
            description: input.description,
            role: input.role,
            status: 'active',
            createdBy: input.createdBy,
            expiresAt: input.expiresAt,
            revokedAt: null,
            createdAt: now,
            updatedAt: now,
        }
        this.accounts.set(id, account)
        this.memberships.set(
            id,
            input.memberships.map((membership) => ({
                id: `mem-${String(this.nextId)}`,
                serviceAccountId: id,
                ...membership,
                createdAt: now,
            }))
        )
        return Effect.succeed(account)
    }

    insertToken(
        organizationId: string,
        accountId: string,
        token: NewServiceAccountToken
    ) {
        this.calls.push('insertToken')
        const account = this.accounts.get(accountId)
        if (account?.organizationId !== organizationId) {
            return Effect.succeed(null)
        }
        const id = `tok-new-${String(this.nextId)}`
        this.nextId += 1
        const now = new Date()
        const stored: StoredToken = {
            id,
            serviceAccountId: accountId,
            name: token.name,
            tokenPrefix: token.tokenPrefix,
            role: token.role,
            expiresAt: token.expiresAt,
            rotatedFromId: token.rotatedFromId,
            rotatedToId: null,
            revokedAt: null,
            lastUsedAt: null,
            createdBy: token.createdBy,
            createdAt: now,
            tokenHash: token.tokenHash,
        }
        this.tokens.set(id, stored)
        return Effect.succeed(this.viewOf(stored))
    }

    revokeAccount(organizationId: string, accountId: string, revokedAt: Date) {
        this.calls.push('revokeAccount')
        const account = this.accounts.get(accountId)
        if (
            account?.organizationId !== organizationId ||
            account.revokedAt !== null
        ) {
            return Effect.succeed(null)
        }
        const updated: ServiceAccountRecord = {
            ...account,
            status: 'revoked',
            revokedAt,
            updatedAt: revokedAt,
        }
        this.accounts.set(accountId, updated)
        for (const token of this.tokens.values()) {
            if (
                token.serviceAccountId === accountId &&
                token.revokedAt === null
            ) {
                this.tokens.set(token.id, { ...token, revokedAt })
            }
        }
        return Effect.succeed(updated)
    }

    revokeToken(
        organizationId: string,
        accountId: string,
        tokenId: string,
        revokedAt: Date
    ) {
        this.calls.push('revokeToken')
        const account = this.accounts.get(accountId)
        if (account?.organizationId !== organizationId) {
            return Effect.succeed(null)
        }
        const token = this.tokens.get(tokenId)
        if (token?.serviceAccountId !== accountId || token.revokedAt !== null) {
            return Effect.succeed(null)
        }
        const updated: StoredToken = { ...token, revokedAt }
        this.tokens.set(tokenId, updated)
        return Effect.succeed(this.viewOf(updated))
    }

    rotateToken(input: RotateServiceAccountTokenInput) {
        this.calls.push('rotateToken')
        const account = this.accounts.get(input.accountId)
        if (account?.organizationId !== input.organizationId) {
            return Effect.succeed(null)
        }
        const current = this.tokens.get(input.tokenId)
        if (
            current?.serviceAccountId !== input.accountId ||
            current.revokedAt !== null
        ) {
            return Effect.succeed(null)
        }
        const oldUpdated: StoredToken = {
            ...current,
            expiresAt: input.overlapEndsAt,
        }
        this.tokens.set(current.id, oldUpdated)
        const id = `tok-new-${String(this.nextId)}`
        this.nextId += 1
        const stored: StoredToken = {
            id,
            serviceAccountId: input.accountId,
            name: input.replacement.name,
            tokenPrefix: input.replacement.tokenPrefix,
            role: input.replacement.role,
            expiresAt: input.replacement.expiresAt,
            rotatedFromId: input.replacement.rotatedFromId,
            rotatedToId: null,
            revokedAt: null,
            lastUsedAt: null,
            createdBy: input.replacement.createdBy,
            createdAt: new Date(),
            tokenHash: input.replacement.tokenHash,
        }
        this.tokens.set(id, stored)
        return Effect.succeed({
            rotated: this.viewOf(oldUpdated),
            issued: this.viewOf(stored),
        })
    }

    scopeTargetExists(
        organizationId: string,
        scopeType: string,
        scopeId: string
    ) {
        this.calls.push('scopeTargetExists')
        return Effect.succeed(
            this.targets.has(`${organizationId}:${scopeType}:${scopeId}`)
        )
    }
}

class FakeOrganizationRepository {
    memberships = new Map<string, string>([
        [`${ORG}:u-owner`, 'owner'],
        [`${ORG}:u-admin`, 'admin'],
        [`${ORG}:u-member`, 'member'],
        [`${ORG}:u-viewer`, 'viewer'],
        [`${OTHER_ORG}:u-other-owner`, 'owner'],
    ])

    membershipOf(organizationId: string, userId: string) {
        const role = this.memberships.get(`${organizationId}:${userId}`)
        return Effect.succeed(role === undefined ? null : { role })
    }
}

describe('ServiceAccountService', () => {
    let repo: FakeServiceAccountRepository
    let organizations: FakeOrganizationRepository
    let audit: {
        events: Record<string, unknown>[]
        record: (event: Record<string, unknown>) => Effect.Effect<void>
    }
    let requireAction: ReturnType<typeof vi.fn>

    beforeEach(() => {
        repo = new FakeServiceAccountRepository()
        organizations = new FakeOrganizationRepository()
        const events: Record<string, unknown>[] = []
        audit = {
            events,
            record: (event) => {
                events.push(event)
                return Effect.void
            },
        }
        requireAction = vi.fn(() => Effect.succeed(undefined))
    })

    const run = <A, E>(
        actor: Actor,
        use: (
            service: ServiceAccountService['Service']
        ) => Effect.Effect<
            A,
            E,
            | Ambient
            | DatabasePort
            | OrganizationRepository
            | ServiceAccountRepository
            | AuditService
            | ApprovalService
            | ApprovalRepository
        >
    ): Effect.Effect<A, E> =>
        Effect.gen(function* () {
            const service = yield* ServiceAccountService
            return yield* use(service)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        ServiceAccountService,
                        new ServiceAccountService.live()
                    ),
                    Layer.succeed(
                        ServiceAccountRepository,
                        repo as unknown as ServiceAccountRepository['Service']
                    ),
                    Layer.succeed(
                        OrganizationRepository,
                        organizations as unknown as OrganizationRepository['Service']
                    ),
                    Layer.succeed(CurrentActor, actor),
                    Layer.succeed(Correlation, { id: 'test' }),
                    Layer.succeed(HttpRequest, systemRequest),
                    Layer.succeed(DatabasePort, {} as never),
                    Layer.succeed(AuditService, audit as never),
                    Layer.succeed(ApprovalService, {
                        requireAction,
                    } as unknown as ApprovalService['Service']),
                    Layer.succeed(ApprovalRepository, {} as never)
                )
            )
        )

    const owner = Actor.user('u-owner', 'admin')
    const member = Actor.user('u-member', 'admin')
    const outsider = Actor.user('u-outsider', 'superAdmin')
    const otherOwner = Actor.user('u-other-owner', 'superAdmin')
    const lowRoleOwner = Actor.user('u-owner', 'user')

    const createInput = {
        name: 'deploy-bot',
        description: 'CI deploy identity',
        role: 'viewer' as const,
        expiresInDays: 30,
        memberships: [
            { scopeType: 'project' as const, scopeId: 'p-1', role: 'member' },
        ],
    }

    it('creates a tenant-bound account with memberships and an audit entry', async () => {
        const before = Date.now()
        const created = await Effect.runPromise(
            run(owner, (service) => service.create(ORG, createInput))
        )
        const after = Date.now()
        expect(created).toMatchObject({
            organizationId: ORG,
            name: 'deploy-bot',
            description: 'CI deploy identity',
            role: 'viewer',
            status: 'active',
            createdBy: 'u-owner',
            memberships: [
                {
                    scopeType: 'project',
                    scopeId: 'p-1',
                    role: 'member',
                },
            ],
            tokens: [],
        })
        expect(created.expiresAt?.getTime()).toBeGreaterThanOrEqual(
            before + 30 * 24 * 60 * 60 * 1000
        )
        expect(created.expiresAt?.getTime()).toBeLessThanOrEqual(
            after + 30 * 24 * 60 * 60 * 1000
        )
        expect(audit.events).toEqual([
            expect.objectContaining({
                action: 'service-account-created',
                actorId: 'u-owner',
                targetId: created.id,
                detail: expect.objectContaining({
                    organizationId: ORG,
                    serviceAccountId: created.id,
                    role: 'viewer',
                }),
            }),
        ])
    })

    it('allows an organization admin member with a sufficient platform role', async () => {
        const created = await Effect.runPromise(
            run(Actor.user('u-admin', 'admin'), (service) =>
                service.create(ORG, { ...createInput, name: 'ci-2' })
            )
        )
        expect(created.role).toBe('viewer')
    })

    it('refuses non-members and members below admin with a safe forbidden reason', async () => {
        for (const actor of [outsider, member]) {
            const refusal = await Effect.runPromise(
                Effect.flip(run(actor, (service) => service.list(ORG)))
            )
            expect(refusal).toBeInstanceOf(ServiceAccountForbidden)
            assert(refusal instanceof ServiceAccountForbidden)
            expect(refusal.publicMessage()).toContain(
                'service_account_forbidden'
            )
            expect(refusal.reason).toBe(
                'you must be an owner or admin of this organization'
            )
        }
        expect(repo.calls).toEqual([])
    })

    it('refuses equal, higher, unknown roles and callers that cannot mint any role', async () => {
        for (const role of ['admin', 'superAdmin', 'owner', 'nope']) {
            const refusal = await Effect.runPromise(
                Effect.flip(
                    run(owner, (service) =>
                        service.create(ORG, { ...createInput, role })
                    )
                )
            )
            expect(refusal).toBeInstanceOf(ServiceAccountForbidden)
            assert(refusal instanceof ServiceAccountForbidden)
            expect(refusal.reason).toContain('ceiling')
        }
        const low = await Effect.runPromise(
            Effect.flip(
                run(lowRoleOwner, (service) => service.create(ORG, createInput))
            )
        )
        expect(low).toBeInstanceOf(ServiceAccountForbidden)
        assert(low instanceof ServiceAccountForbidden)
        expect(low.reason).toContain('cannot mint any service account role')
        expect(repo.calls).toEqual([])
    })

    it('validates duplicate memberships, expiry bounds and cross-tenant scope targets', async () => {
        const duplicate = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create(ORG, {
                        ...createInput,
                        memberships: [
                            {
                                scopeType: 'project',
                                scopeId: 'p-1',
                                role: 'member',
                            },
                            {
                                scopeType: 'project',
                                scopeId: 'p-1',
                                role: 'viewer',
                            },
                        ],
                    })
                )
            )
        )
        expect(duplicate).toBeInstanceOf(ServiceAccountInvalid)

        const expiry = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create(ORG, {
                        ...createInput,
                        name: 'too-long',
                        expiresInDays: 366,
                    })
                )
            )
        )
        expect(expiry).toBeInstanceOf(ServiceAccountInvalid)

        const crossTarget = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create(ORG, {
                        ...createInput,
                        name: 'cross-target',
                        memberships: [
                            {
                                scopeType: 'project',
                                scopeId: 'p-2',
                                role: 'member',
                            },
                        ],
                    })
                )
            )
        )
        expect(crossTarget).toBeInstanceOf(ServiceAccountForbidden)
        assert(crossTarget instanceof ServiceAccountForbidden)
        expect(crossTarget.reason).toContain(
            'scope target is not part of this organization'
        )
    })

    it('refuses a duplicate live account name', async () => {
        const refusal = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create(ORG, {
                        ...createInput,
                        name: 'existing-bot',
                    })
                )
            )
        )
        // The seeded account has the same name; insertion returns null -> typed invalid.
        expect(refusal).toBeInstanceOf(ServiceAccountInvalid)
    })

    it('lists and gets only accounts in the target organization', async () => {
        const other = accountRecord({
            id: OTHER_ACCOUNT,
            organizationId: OTHER_ORG,
            name: 'other-bot',
        })
        repo.accounts.set(other.id, other)
        const listed = await Effect.runPromise(
            run(owner, (service) => service.list(ORG))
        )
        expect(listed.map((account) => account.id)).toEqual([ACCOUNT])

        const crossAccount = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) => service.get(ORG, OTHER_ACCOUNT))
            )
        )
        expect(crossAccount).toBeInstanceOf(ServiceAccountNotFound)

        const otherList = await Effect.runPromise(
            run(otherOwner, (service) => service.list(OTHER_ORG))
        )
        expect(otherList.map((account) => account.id)).toEqual([OTHER_ACCOUNT])
    })

    it('mints a dsa_ token once, stores only digest and prefix, and audits without secrets', async () => {
        const issued = await Effect.runPromise(
            run(owner, (service) =>
                service.mintToken(ORG, ACCOUNT, {
                    name: 'ci',
                    expiresInDays: 7,
                })
            )
        )
        expect(issued.token.startsWith('dsa_')).toBe(true)
        expect(issued.tokenPrefix).toBe(issued.token.slice(0, 12))
        expect(issued.tokenMetadata.id).toBe(issued.tokenId)
        expect(issued.tokenMetadata).toMatchObject({
            role: 'viewer',
            name: 'ci',
            revokedAt: null,
            rotatedFromId: null,
            rotatedToId: null,
        })
        const stored = repo.tokens.get(issued.tokenId)
        expect(stored?.tokenHash).toBe(
            createHash('sha256').update(issued.token, 'utf8').digest('hex')
        )
        expect(stored?.tokenPrefix).toBe(issued.token.slice(0, 12))
        expect(JSON.stringify(issued.tokenMetadata)).not.toContain(issued.token)
        expect(JSON.stringify(issued.tokenMetadata)).not.toContain(
            stored?.tokenHash ?? ''
        )
        expect(JSON.stringify(audit.events)).not.toContain(issued.token)
        expect(JSON.stringify(audit.events)).not.toContain(
            stored?.tokenHash ?? ''
        )
        expect(audit.events).toEqual([
            expect.objectContaining({
                action: 'service-account-token-minted',
                targetId: issued.tokenId,
                detail: expect.objectContaining({
                    organizationId: ORG,
                    serviceAccountId: ACCOUNT,
                    tokenId: issued.tokenId,
                    tokenPrefix: issued.tokenPrefix,
                    role: 'viewer',
                }),
            }),
        ])
        expect(requireAction).toHaveBeenCalledWith({
            actionType: 'service-account.token.mint',
            actionId: ACCOUNT,
            resourceHash: sha256Hex(
                ['service-account.token.mint', ORG, ACCOUNT].join('\u0000')
            ),
            permission: 'token:create',
        })
    })

    it('refuses mint/rotate on a revoked or expired account and revoked/expired token before writes', async () => {
        repo.accounts.set(
            ACCOUNT,
            accountRecord({ status: 'revoked', revokedAt: new Date() })
        )
        const revokedAccount = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) => service.mintToken(ORG, ACCOUNT, {}))
            )
        )
        expect(revokedAccount).toBeInstanceOf(ServiceAccountRevoked)

        repo.accounts.set(
            ACCOUNT,
            accountRecord({ expiresAt: new Date(Date.now() - 1) })
        )
        const expiredAccount = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) => service.mintToken(ORG, ACCOUNT, {}))
            )
        )
        expect(expiredAccount).toBeInstanceOf(ServiceAccountExpired)

        repo.accounts.set(ACCOUNT, accountRecord())
        repo.seedToken({ revokedAt: new Date() })
        const revokedToken = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.rotateToken(ORG, ACCOUNT, TOKEN, {})
                )
            )
        )
        expect(revokedToken).toBeInstanceOf(ServiceAccountRevoked)

        repo.seedToken({ expiresAt: new Date(Date.now() - 1) })
        const expiredToken = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.rotateToken(ORG, ACCOUNT, TOKEN, {})
                )
            )
        )
        expect(expiredToken).toBeInstanceOf(ServiceAccountExpired)
        expect(requireAction).not.toHaveBeenCalled()
        expect(repo.calls).not.toContain('insertToken')
        expect(repo.calls).not.toContain('rotateToken')
        expect(audit.events).toEqual([])
    })

    it('refuses an approval failure before any mint/rotate/revoke mutation or audit', async () => {
        requireAction.mockReturnValueOnce(
            Effect.fail(
                new ApprovalForbidden({
                    reason: 'approval required: ask another admin',
                })
            )
        )
        const mint = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) => service.mintToken(ORG, ACCOUNT, {}))
            )
        )
        expect(mint).toBeInstanceOf(ServiceAccountForbidden)
        expect(repo.calls).not.toContain('insertToken')
        expect(audit.events).toEqual([])

        repo.seedToken()
        requireAction.mockReturnValueOnce(
            Effect.fail(new ApprovalForbidden({ reason: 'no approval' }))
        )
        const rotate = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.rotateToken(ORG, ACCOUNT, TOKEN, {})
                )
            )
        )
        expect(rotate).toBeInstanceOf(ServiceAccountForbidden)
        expect(repo.calls).not.toContain('rotateToken')

        requireAction.mockReturnValueOnce(
            Effect.fail(new ApprovalForbidden({ reason: 'no approval' }))
        )
        const revokeToken = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.revokeToken(ORG, ACCOUNT, TOKEN)
                )
            )
        )
        expect(revokeToken).toBeInstanceOf(ServiceAccountForbidden)
        expect(repo.calls).not.toContain('revokeToken')

        requireAction.mockReturnValueOnce(
            Effect.fail(new ApprovalForbidden({ reason: 'no approval' }))
        )
        const revokeAccount = await Effect.runPromise(
            Effect.flip(run(owner, (service) => service.revoke(ORG, ACCOUNT)))
        )
        expect(revokeAccount).toBeInstanceOf(ServiceAccountForbidden)
        expect(repo.calls).not.toContain('revokeAccount')
        expect(audit.events).toEqual([])
    })

    it('rotates with a 24h default overlap, caps the old expiry and links lineage', async () => {
        const seeded = repo.seedToken()
        const before = Date.now()
        const rotated = await Effect.runPromise(
            run(owner, (service) =>
                service.rotateToken(ORG, ACCOUNT, TOKEN, { expiresInDays: 30 })
            )
        )
        const after = Date.now()
        expect(rotated.token.startsWith('dsa_')).toBe(true)
        expect(rotated.tokenId).not.toBe(TOKEN)
        expect(rotated.tokenMetadata.rotatedFromId).toBe(TOKEN)
        expect(rotated.tokenMetadata.role).toBe('viewer')
        expect(rotated.tokenPrefix).toBe(rotated.token.slice(0, 12))
        expect(rotated.rotated.id).toBe(TOKEN)
        expect(rotated.rotated.rotatedToId).toBe(rotated.tokenId)
        expect(rotated.rotated.revokedAt).toBeNull()
        const overlapAt = rotated.rotated.expiresAt.getTime()
        expect(overlapAt).toBeGreaterThanOrEqual(before + 24 * 60 * 60 * 1000)
        expect(overlapAt).toBeLessThanOrEqual(after + 24 * 60 * 60 * 1000 + 5)
        expect(overlapAt).toBeLessThan(seeded.expiresAt.getTime())
        expect(
            rotated.tokenMetadata.expiresAt.getTime()
        ).toBeGreaterThanOrEqual(overlapAt + 60_000)
        expect(repo.tokens.get(TOKEN)?.expiresAt.getTime()).toBe(overlapAt)
        expect(repo.tokens.get(rotated.tokenId)?.rotatedFromId).toBe(TOKEN)
        expect(requireAction).toHaveBeenCalledWith({
            actionType: 'service-account.token.rotate',
            actionId: TOKEN,
            resourceHash: sha256Hex(
                ['service-account.token.rotate', ORG, TOKEN].join('\u0000')
            ),
            permission: 'token:create',
        })
        const rawHash = createHash('sha256')
            .update(rotated.token, 'utf8')
            .digest('hex')
        expect(JSON.stringify(audit.events)).not.toContain(rotated.token)
        expect(JSON.stringify(audit.events)).not.toContain(rawHash)
        expect(audit.events).toEqual([
            expect.objectContaining({
                action: 'service-account-token-rotated',
                targetId: rotated.tokenId,
                detail: expect.objectContaining({
                    organizationId: ORG,
                    serviceAccountId: ACCOUNT,
                    tokenId: rotated.tokenId,
                    previousTokenId: TOKEN,
                    tokenPrefix: rotated.tokenPrefix,
                    role: 'viewer',
                    overlapHours: 24,
                }),
            }),
        ])
    })

    it('refuses rotating an already rotated token and invalid overlap/expiry', async () => {
        repo.seedToken({ id: TOKEN })
        const successor = repo.seedToken({
            id: 'tok-2',
            rotatedFromId: TOKEN,
        })
        expect(successor.rotatedFromId).toBe(TOKEN)
        const alreadyRotated = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.rotateToken(ORG, ACCOUNT, TOKEN, {})
                )
            )
        )
        expect(alreadyRotated).toBeInstanceOf(ServiceAccountInvalid)
        expect(requireAction).not.toHaveBeenCalled()

        repo.tokens.clear()
        repo.seedToken()
        const badOverlap = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.rotateToken(ORG, ACCOUNT, TOKEN, {
                        overlapHours: 73,
                    })
                )
            )
        )
        expect(badOverlap).toBeInstanceOf(ServiceAccountInvalid)
        const badExpiry = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.rotateToken(ORG, ACCOUNT, TOKEN, {
                        expiresInDays: 0,
                    })
                )
            )
        )
        expect(badExpiry).toBeInstanceOf(ServiceAccountInvalid)
    })

    it('revokes the last token while leaving the account active, and audits the prefix only', async () => {
        repo.seedToken()
        await Effect.runPromise(
            run(owner, (service) => service.revokeToken(ORG, ACCOUNT, TOKEN))
        )
        expect(repo.tokens.get(TOKEN)?.revokedAt).not.toBeNull()
        expect(repo.accounts.get(ACCOUNT)?.status).toBe('active')
        expect(requireAction).toHaveBeenCalledWith({
            actionType: 'service-account.token.revoke',
            actionId: TOKEN,
            resourceHash: sha256Hex(
                ['service-account.token.revoke', ORG, TOKEN].join('\u0000')
            ),
            permission: 'token:revoke',
        })
        expect(audit.events).toEqual([
            expect.objectContaining({
                action: 'service-account-token-revoked',
                targetId: TOKEN,
                detail: expect.objectContaining({
                    organizationId: ORG,
                    serviceAccountId: ACCOUNT,
                    tokenId: TOKEN,
                    tokenPrefix: 'dsa_oldprefi',
                    role: 'viewer',
                }),
            }),
        ])

        const again = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.revokeToken(ORG, ACCOUNT, TOKEN)
                )
            )
        )
        expect(again).toBeInstanceOf(ServiceAccountRevoked)
    })

    it('revokes the account and its tokens together through one repository transaction', async () => {
        repo.seedToken({ id: TOKEN })
        repo.seedToken({ id: 'tok-2', rotatedFromId: TOKEN })
        await Effect.runPromise(
            run(owner, (service) => service.revoke(ORG, ACCOUNT))
        )
        expect(repo.calls).toContain('revokeAccount')
        expect(repo.accounts.get(ACCOUNT)?.status).toBe('revoked')
        expect(repo.accounts.get(ACCOUNT)?.revokedAt).not.toBeNull()
        expect(repo.tokens.get(TOKEN)?.revokedAt).not.toBeNull()
        expect(repo.tokens.get('tok-2')?.revokedAt).not.toBeNull()
        expect(requireAction).toHaveBeenCalledWith({
            actionType: 'service-account.revoke',
            actionId: ACCOUNT,
            resourceHash: sha256Hex(
                ['service-account.revoke', ORG, ACCOUNT].join('\u0000')
            ),
            permission: 'token:revoke',
        })
        expect(audit.events).toEqual([
            expect.objectContaining({
                action: 'service-account-revoked',
                targetId: ACCOUNT,
                detail: expect.objectContaining({
                    organizationId: ORG,
                    serviceAccountId: ACCOUNT,
                    role: 'viewer',
                }),
            }),
        ])
        const again = await Effect.runPromise(
            Effect.flip(run(owner, (service) => service.revoke(ORG, ACCOUNT)))
        )
        expect(again).toBeInstanceOf(ServiceAccountRevoked)
    })

    it('never reaches another tenant account or token through an organization-scoped path', async () => {
        const other = accountRecord({
            id: OTHER_ACCOUNT,
            organizationId: OTHER_ORG,
            name: 'other-bot',
        })
        repo.accounts.set(other.id, other)
        repo.seedToken({
            id: 'tok-other',
            serviceAccountId: OTHER_ACCOUNT,
        })
        const revokeAccount = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) => service.revoke(ORG, OTHER_ACCOUNT))
            )
        )
        expect(revokeAccount).toBeInstanceOf(ServiceAccountNotFound)

        requireAction.mockClear()
        const mint = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.mintToken(ORG, OTHER_ACCOUNT, {})
                )
            )
        )
        expect(mint).toBeInstanceOf(ServiceAccountNotFound)

        const revokeToken = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.revokeToken(ORG, ACCOUNT, 'tok-other')
                )
            )
        )
        expect(revokeToken).toBeInstanceOf(ServiceAccountNotFound)
        expect(requireAction).not.toHaveBeenCalled()
    })
})
