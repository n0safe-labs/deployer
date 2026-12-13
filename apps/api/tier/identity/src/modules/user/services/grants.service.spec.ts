import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
    type Ambient,
} from '@n0safe-labs/effect-core'
import { ForbiddenError } from '@n0safe-labs/errors'

import { capabilitiesOfRole } from '@deployer/auth/authz'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { AuditService } from '@identity/modules/audit/audit/audit.service'
import { RoleService } from '@identity/modules/role/role.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import { UserForbidden, UserInvalid, UserNotFound } from '../domain/user.errors'
import { UserRepository } from '../repositories/user.repository'

import {
    BASELINE_ROLE,
    GrantsService,
    type GrantFailure,
} from './grants.service'

import type { User } from '../domain/user.types'

const admin = { userId: 'admin-1', role: 'admin' }
const root = { userId: 'root-1', role: 'superAdmin' }
const member = { userId: 'user-1', role: 'user' }

const userRow = (overrides: Partial<User> = {}): User =>
    ({
        id: 'target-1',
        name: 'Ada',
        email: 'ada@example.com',
        role: 'viewer',
        banned: false,
        ...overrides,
    }) as User

/**
 * `AUTH-052`: `user.role` is a projection, and `Grants` is its only writer.
 *
 * These cases are the escalation attempts, not the happy path: an admin minting its own rank or the
 * root role, a plain account granting anything, a demotion of the last usable owner, and a revoke
 * that has to land on the baseline.
 */
describe('GrantsService', () => {
    const repo = {
        findById: vi.fn(),
        applySecurityChange: vi.fn(),
        countActiveByRole: vi.fn(),
    }
    const roleRows = [
        {
            name: 'superAdmin',
            rank: 3,
            permissions: [...capabilitiesOfRole('superAdmin')],
        },
        {
            name: 'admin',
            rank: 2,
            permissions: [...capabilitiesOfRole('admin')],
        },
        {
            name: 'viewer',
            rank: 0,
            permissions: [...capabilitiesOfRole('viewer')],
        },
        { name: 'user', rank: -1, permissions: [] },
    ]
    const roles = {
        isKnownPlatformRole: vi.fn(),
        platformRole: vi.fn(),
    }
    const roleOf = (name: string) =>
        roleRows.find((row) => row.name === name) ?? null
    const audit = { record: vi.fn(() => Effect.void) }

    beforeEach(() => {
        vi.clearAllMocks()
        repo.findById.mockImplementation(() =>
            Effect.succeed(userRow({ role: 'viewer' }))
        )
        repo.applySecurityChange.mockImplementation(
            (id: string, patch: object) =>
                Effect.succeed(userRow({ id, ...patch }))
        )
        repo.countActiveByRole.mockImplementation(() => Effect.succeed(2))
        roles.isKnownPlatformRole.mockImplementation(() => Effect.succeed(true))
        roles.platformRole.mockImplementation((name: string) =>
            Effect.succeed(roleOf(name))
        )
        audit.record.mockImplementation(() => Effect.void)
    })

    const grants = new GrantsService.live()

    type Requirements =
        | Ambient
        | UserRepository
        | DatabasePort
        | StepUpService
        | RoleService
        | AuditService

    const run = (
        actor: { userId: string; role: string },
        use: (
            grants: GrantsService['Service']
        ) => Effect.Effect<unknown, GrantFailure, Requirements>,
        stepUp: 'ok' | 'missing' = 'ok'
    ): Effect.Effect<unknown, GrantFailure> =>
        use(grants).pipe(
            Effect.provideService(UserRepository, repo as never),
            Effect.provideService(
                CurrentActor,
                Actor.user(actor.userId, actor.role)
            ),
            Effect.provideService(Correlation, { id: 'test' }),
            Effect.provideService(HttpRequest, systemRequest),
            Effect.provideService(DatabasePort, {} as never),
            Effect.provideService(RoleService, roles as never),
            Effect.provideService(AuditService, audit as never),
            Effect.provideService(StepUpService, {
                assertCritical: () =>
                    stepUp === 'ok'
                        ? Effect.void
                        : Effect.fail(new ForbiddenError('step-up required')),
                status: () => Effect.die(new Error('unused')),
            } as unknown as StepUpService['Service'])
        )

    const failureOf = (effect: Effect.Effect<unknown, GrantFailure>) =>
        Effect.runPromise(Effect.flip(effect))

    it.each(['superAdmin', 'admin'] as const)(
        'refuses an admin granting its own rank or above (%s)',
        async (role) => {
            const outcome = await failureOf(
                run(admin, (g) => g.assign('target-1', role))
            )

            expect(outcome).toBeInstanceOf(UserForbidden)
            expect(repo.applySecurityChange).not.toHaveBeenCalled()
        }
    )

    it('refuses a plain account granting any role', async () => {
        const outcome = await failureOf(
            run(member, (g) => g.assign('target-1', 'viewer'))
        )

        expect(outcome).toBeInstanceOf(UserForbidden)
        expect(repo.applySecurityChange).not.toHaveBeenCalled()
    })

    it('refuses an admin acting on a superAdmin', async () => {
        repo.findById.mockReturnValue(
            Effect.succeed(userRow({ role: 'superAdmin' }))
        )

        const outcome = await failureOf(
            run(admin, (g) => g.assign('target-1', 'viewer'))
        )

        expect(outcome).toBeInstanceOf(UserForbidden)
        expect(repo.applySecurityChange).not.toHaveBeenCalled()
    })

    it('refuses without a fresh passkey proof', async () => {
        const outcome = await failureOf(
            run(root, (g) => g.assign('target-1', 'admin'), 'missing')
        )

        expect(outcome).toBeInstanceOf(UserForbidden)
        expect(repo.applySecurityChange).not.toHaveBeenCalled()
    })

    it('refuses a role the roles table does not know', async () => {
        roles.platformRole.mockImplementation(() => Effect.succeed(null))

        const outcome = await failureOf(
            run(root, (g) => g.assign('target-1', 'admin'))
        )

        expect(outcome).toBeInstanceOf(UserInvalid)
        expect(repo.applySecurityChange).not.toHaveBeenCalled()
    })

    it('refuses a role whose permissions exceed the grantor’s, even at a lower rank', async () => {
        // A low-rank custom role holding a permission `admin` does not have: rank alone would let it through.
        roles.platformRole.mockImplementation((name: string) =>
            Effect.succeed(
                name === 'auditor'
                    ? {
                          name: 'auditor',
                          rank: 1,
                          permissions: ['user:delete'],
                      }
                    : roleOf(name)
            )
        )

        const outcome = await failureOf(
            run(admin, (g) => g.assign('target-1', 'auditor'))
        )

        expect(outcome).toBeInstanceOf(UserForbidden)
        expect(repo.applySecurityChange).not.toHaveBeenCalled()
    })

    it('answers not found for an unknown target', async () => {
        repo.findById.mockReturnValue(Effect.succeed(null))

        const outcome = await failureOf(
            run(root, (g) => g.assign('target-1', 'admin'))
        )

        expect(outcome).toBeInstanceOf(UserNotFound)
    })

    it('refuses demoting the last usable owner', async () => {
        repo.findById.mockReturnValue(
            Effect.succeed(userRow({ role: 'superAdmin' }))
        )
        repo.countActiveByRole.mockReturnValue(Effect.succeed(1))

        const outcome = await failureOf(
            run(root, (g) => g.assign('root-2', 'admin'))
        )

        expect(outcome).toBeInstanceOf(UserForbidden)
        expect(repo.applySecurityChange).not.toHaveBeenCalled()
    })

    it('writes a lower role as the projection and audits it', async () => {
        await Effect.runPromise(run(root, (g) => g.assign('target-1', 'admin')))

        expect(repo.applySecurityChange).toHaveBeenCalledWith('target-1', {
            role: 'admin',
        })
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'role-change',
                detail: { from: 'viewer', to: 'admin' },
            })
        )
    })

    it('revoke removes the grant and lands on the baseline role', async () => {
        await Effect.runPromise(run(root, (g) => g.revoke('target-1')))

        expect(repo.applySecurityChange).toHaveBeenCalledWith('target-1', {
            role: BASELINE_ROLE,
        })
        expect(BASELINE_ROLE).toBe('user')
    })
})
