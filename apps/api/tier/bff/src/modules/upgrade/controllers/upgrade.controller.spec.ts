/* eslint-disable @typescript-eslint/no-unsafe-assignment -- vitest matchers are `any` */
import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { UpgradePlan, UpgradeStatus } from '@deployer/bff-contracts'

import {
    AuthUtilsEmpty,
    type UserSession,
} from '@/core/modules/auth/orpc/auth-utils'
import { SessionResolver } from '@/core/modules/auth/orpc/session-resolver'

import { UpgradeService } from '../services/upgrade.service'

import { UpgradeController } from './upgrade.controller'

const STATUS: UpgradeStatus = {
    status: 'planned',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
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
    warnings: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

const PLAN: UpgradePlan = {
    planId: 'upgrade-plan-1',
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    imageSource: 'registry',
    images: [],
    steps: [],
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
        }).pipe(Context.add(UpgradeService, upgrade)),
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
            call(controller.plan(), { confirm: true }, { context })
        ).resolves.toMatchObject({ planId: 'upgrade-plan-1' })
        await expect(
            call(
                controller.begin(),
                { planId: 'upgrade-plan-1', confirm: true },
                { context }
            )
        ).resolves.toMatchObject({ status: 'planned' })

        expect(upgrade.plan).toHaveBeenCalledWith(true)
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

        expect(upgrade.status).not.toHaveBeenCalled()
        expect(upgrade.apply).not.toHaveBeenCalled()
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
