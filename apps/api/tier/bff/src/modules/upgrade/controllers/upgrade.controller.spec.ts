/* eslint-disable @typescript-eslint/no-unsafe-assignment -- vitest matchers are `any` */
import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    UpgradePlan,
    UpgradePreflight,
    UpgradeStatus,
} from '@deployer/bff-contracts'

import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'

import { UpgradeService } from '../services/upgrade.service'

import { UpgradeController } from './upgrade.controller'

const PREFLIGHT: UpgradePreflight = {
    ready: true,
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    checks: [],
    checkedAt: '2026-01-01T00:00:00.000Z',
}

const STATUS: UpgradeStatus = {
    status: 'planned',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    deployedReleaseVersion: null,
    deployedServices: [],
    operationId: 'upgrade-op-1',
    detail: null,
    steps: [
        {
            id: 'planned',
            label: 'Plan recorded',
            state: 'active',
            detail: null,
        },
    ],
    preflight: PREFLIGHT,
    backupId: null,
    backupVerifiedAt: null,
    warnings: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

const PLAN: UpgradePlan = {
    planId: 'upgrade-plan-1',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    imageSource: 'registry',
    images: [],
    services: [],
    steps: [],
    preflight: PREFLIGHT,
    warnings: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

function makeWorld(role: string | null) {
    const upgrade = {
        status: vi.fn(() => Effect.succeed(STATUS)),
        updates: vi.fn(() =>
            Effect.succeed({
                currentVersion: '1.0.0',
                channels: [],
                source: 'unconfigured' as const,
                sourceUrls: [],
                warnings: [],
                checkedAt: '2026-01-01T00:00:00.000Z',
            })
        ),
        preflight: vi.fn(() => Effect.succeed(PREFLIGHT)),
        runs: vi.fn(() =>
            Effect.succeed({
                runs: [
                    {
                        id: '11111111-1111-4111-8111-111111111111',
                        planId: 'upgrade-plan-1',
                        operationId: null,
                        status: 'planned' as const,
                        channel: 'stable' as const,
                        currentVersion: '1.0.0',
                        targetVersion: '2.0.0',
                        imageSource: 'registry' as const,
                        preflight: PREFLIGHT,
                        steps: [],
                        attempts: 1,
                        detail: null,
                        createdBy: 'user-1',
                        createdAt: '2026-01-01T00:00:00.000Z',
                        updatedAt: '2026-01-01T00:00:00.000Z',
                        backupId: null,
                        backupVerifiedAt: null,
                    },
                ],
            })
        ),
        plan: vi.fn(() => Effect.succeed(PLAN)),
        begin: vi.fn(() => Effect.succeed(STATUS)),
        apply: vi.fn(() => Effect.succeed(STATUS)),
        rollback: vi.fn(() => Effect.succeed(STATUS)),
    }
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: { id: 'user-1', role },
              } as unknown as UserSession)
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(
            Context.add(
                UpgradeService,
                upgrade as unknown as UpgradeService['Service']
            )
        ),
    }
    return { upgrade, context }
}

const controller = new UpgradeController()

describe('upgrade controller access', () => {
    it('lets a platform operator read the status', async () => {
        const { context, upgrade } = makeWorld('operator')

        await expect(
            call(controller.status(), {}, { context })
        ).resolves.toMatchObject({ status: 'planned' })
        expect(upgrade.status).toHaveBeenCalledOnce()
    })

    it('lets a platform operator read the advisory update check', async () => {
        const { context, upgrade } = makeWorld('operator')

        await expect(
            call(controller.updates(), {}, { context })
        ).resolves.toMatchObject({ source: 'unconfigured' })
        expect(upgrade.updates).toHaveBeenCalledOnce()
    })

    it('lets a platform operator read the preflight and run history', async () => {
        const { context, upgrade } = makeWorld('operator')

        await expect(
            call(controller.preflight(), { channel: 'canary' }, { context })
        ).resolves.toMatchObject({ ready: true })
        await expect(
            call(controller.runs(), { query: { limit: 5 } }, { context })
        ).resolves.toMatchObject({ runs: [expect.anything()] })

        expect(upgrade.preflight).toHaveBeenCalledWith(
            { channel: 'canary' },
            expect.any(String)
        )
        expect(upgrade.runs).toHaveBeenCalledWith(5)
    })

    it('refuses the update check to a non-operations role', async () => {
        const { context, upgrade } = makeWorld('viewer')

        await expect(
            call(controller.updates(), {}, { context })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(upgrade.updates).not.toHaveBeenCalled()
    })

    it('lets an admin plan and begin', async () => {
        const { context, upgrade } = makeWorld('admin')

        await expect(
            call(
                controller.plan(),
                { confirm: true, channel: 'stable' },
                { context }
            )
        ).resolves.toMatchObject({ planId: 'upgrade-plan-1' })
        await expect(
            call(
                controller.begin(),
                { planId: 'upgrade-plan-1', confirm: true },
                { context }
            )
        ).resolves.toMatchObject({ status: 'planned' })

        expect(upgrade.plan).toHaveBeenCalledWith(
            { confirm: true, channel: 'stable' },
            'user-1'
        )
        expect(upgrade.begin).toHaveBeenCalledWith('upgrade-plan-1', true)
    })

    it('refuses a non-operations role and never reaches the service', async () => {
        const { context, upgrade } = makeWorld('viewer')

        await expect(
            call(controller.status(), {}, { context })
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            message: expect.stringContaining('superAdmin, admin, operator'),
        })
        await expect(
            call(
                controller.apply(),
                { operationId: 'upgrade-op-1', confirm: true },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(controller.preflight(), { channel: 'stable' }, { context })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(controller.runs(), { query: { limit: 20 } }, { context })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })

        expect(upgrade.status).not.toHaveBeenCalled()
        expect(upgrade.apply).not.toHaveBeenCalled()
        expect(upgrade.preflight).not.toHaveBeenCalled()
        expect(upgrade.runs).not.toHaveBeenCalled()
    })

    it('refuses an anonymous caller with 401', async () => {
        const { context, upgrade } = makeWorld(null)

        await expect(
            call(controller.status(), {}, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(upgrade.status).not.toHaveBeenCalled()
    })

    it('forwards the issued operation id and confirmation on apply and rollback', async () => {
        const { context, upgrade } = makeWorld('superAdmin')

        await call(
            controller.apply(),
            { operationId: 'upgrade-op-1', confirm: true },
            { context }
        )
        await call(
            controller.rollback(),
            { operationId: 'upgrade-op-1', confirm: true },
            { context }
        )

        expect(upgrade.apply).toHaveBeenCalledWith('upgrade-op-1', true)
        expect(upgrade.rollback).toHaveBeenCalledWith('upgrade-op-1', true)
    })
})
