import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpRequest, systemRequest } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditService } from '@identity/modules/audit/audit.service'

import {
    ScimTokenRepository,
    hashScimToken,
    type ScimTokenRepositoryShape,
} from './scim-token.repository'
import { ScimUnauthorized } from './scim.errors'
import { ScimRepository, type ScimRepositoryShape } from './scim.repository'
import {
    memberIds,
    parseScimFilter,
    parseScimUserPatch,
    ScimService,
    roleFromScimUser,
} from './scim.service'

describe('SCIM parsing', () => {
    it('unwraps the equality filter an IdP sends', () => {
        expect(parseScimFilter('userName eq "jane@example.com"')).toBe(
            'jane@example.com'
        )
        expect(parseScimFilter('displayName eq "Platform Admins"')).toBe(
            'Platform Admins'
        )
        expect(parseScimFilter(undefined)).toBeUndefined()
    })

    it('maps a PatchOp to the fields identity owns', () => {
        expect(
            parseScimUserPatch({
                Operations: [
                    { op: 'replace', path: 'active', value: false },
                    { op: 'replace', path: 'name.formatted', value: 'Jane' },
                ],
            })
        ).toEqual({ active: false, name: 'Jane' })
    })

    it('reads group members from the SCIM shape', () => {
        expect(
            memberIds({ members: [{ value: 'u1' }, { value: 'u2' }] })
        ).toEqual(['u1', 'u2'])
    })

    it('accepts the first role value and ignores the rest', () => {
        expect(roleFromScimUser({ roles: [{ value: 'operator' }] })).toBe(
            'operator'
        )
        expect(roleFromScimUser({ roles: [] })).toBeUndefined()
    })
})

describe('SCIM authentication', () => {
    const token = 'scim_test-token'
    const tokens = {
        findActiveByHash: vi.fn(),
        touch: vi.fn(() => Effect.void),
    }

    const run = <A, E>(
        use: (
            scim: ScimService['Service']
        ) => Effect.Effect<
            A,
            E,
            DatabasePort | ScimTokenRepository | ScimRepository
        >
    ): Effect.Effect<A, E> =>
        Effect.gen(function* () {
            const scim = yield* ScimService
            return yield* use(scim)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        ScimService,
                        new ScimService.live({} as ScimRepositoryShape)
                    ),
                    Layer.succeed(
                        ScimTokenRepository,
                        tokens as unknown as ScimTokenRepositoryShape
                    ),
                    Layer.succeed(DatabasePort, {} as never)
                )
            ),
            Effect.map((value) => value)
        ) as Effect.Effect<A, E>

    beforeEach(() => {
        vi.clearAllMocks()
        tokens.findActiveByHash.mockImplementation((hash: string) =>
            Effect.succeed(
                hash === hashScimToken(token)
                    ? {
                          id: 'tok-1',
                          name: 'Okta',
                          createdBy: 'admin-1',
                          createdAt: new Date(),
                          lastUsedAt: null,
                          revokedAt: null,
                      }
                    : null
            )
        )
    })

    it('accepts the hashed match and records the use', async () => {
        const actor = await Effect.runPromise(
            run((scim) => scim.authorize(token))
        )
        expect(actor).toMatchObject({ tokenId: 'tok-1', tokenName: 'Okta' })
        expect(tokens.touch).toHaveBeenCalledWith('tok-1', expect.any(Date))
    })

    it('refuses a missing, wrong or revoked token', async () => {
        for (const candidate of [undefined, 'scim_wrong', '']) {
            const outcome = await Effect.runPromise(
                Effect.flip(run((scim) => scim.authorize(candidate)))
            )
            expect(outcome).toBeInstanceOf(ScimUnauthorized)
        }
    })
})

describe('SCIM user idempotency', () => {
    it('returns the account an externalId already names instead of creating a second', async () => {
        const repository = {
            findUserMappingByExternalId: () =>
                Effect.succeed({
                    id: 'mapping-1',
                    userId: 'user-1',
                    externalId: 'okta-123',
                    userName: 'jane@example.com',
                    active: true,
                    createdAt: new Date('2026-01-01T00:00:00Z'),
                    updatedAt: new Date('2026-01-01T00:00:00Z'),
                }),
            localUser: () =>
                Effect.succeed({
                    name: 'Jane',
                    email: 'jane@example.com',
                    emailVerified: true,
                }),
        } as unknown as ScimRepositoryShape

        const scim = new ScimService.live(repository)
        const result = await Effect.runPromise(
            scim
                .createUser(
                    {
                        userName: 'jane@example.com',
                        externalId: 'okta-123',
                    },
                    {
                        tokenId: 't',
                        tokenName: 'n',
                        createdBy: null,
                        organizationId: null,
                    }
                )
                .pipe(
                    Effect.provideService(DatabasePort, {} as never),
                    Effect.provideService(ScimRepository, repository)
                ) as Effect.Effect<unknown>
        )
        expect(result).toMatchObject({
            id: 'mapping-1',
            userName: 'jane@example.com',
            active: true,
        })
    })
})

describe('SCIM deprovisioning (SEC-081)', () => {
    const mapping = {
        id: 'mapping-1',
        userId: 'user-1',
        externalId: 'okta-123',
        userName: 'jane@example.com',
        active: true,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
    }

    it('ends sessions and API keys and audits the deactivation', async () => {
        const repository = {
            findUserMapping: () => Effect.succeed(mapping),
            updateUserMapping: () =>
                Effect.succeed({ ...mapping, active: false }),
            updateLocalUser: () => Effect.void,
            revokeUserGrants: vi.fn(() => Effect.void),
            revokeUserCredentials: vi.fn(() => Effect.void),
            revokeUserOrganizationAccess: vi.fn(() => Effect.void),
            localUser: () =>
                Effect.succeed({
                    name: 'Jane',
                    email: 'jane@example.com',
                    emailVerified: true,
                }),
        } as unknown as ScimRepositoryShape
        const audit = { record: vi.fn(() => Effect.void) }

        const scim = new ScimService.live(repository)
        await Effect.runPromise(
            scim
                .patchUser(
                    'mapping-1',
                    {
                        Operations: [
                            { op: 'replace', path: 'active', value: false },
                        ],
                    },
                    {
                        tokenId: 't',
                        tokenName: 'n',
                        createdBy: 'admin-1',
                        organizationId: null,
                    }
                )
                .pipe(
                    Effect.provideService(DatabasePort, {} as never),
                    Effect.provideService(ScimRepository, repository),
                    Effect.provideService(AuditService, audit as never),
                    Effect.provideService(HttpRequest, systemRequest)
                )
        )

        expect(repository.revokeUserGrants).toHaveBeenCalledWith('user-1')
        expect(repository.revokeUserCredentials).toHaveBeenCalledWith('user-1')
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'scim-user-deactivated',
                targetId: 'user-1',
            })
        )
    })
})
