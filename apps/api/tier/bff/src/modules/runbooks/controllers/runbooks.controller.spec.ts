import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { RunbookCreateBody } from '@deployer/bff-contracts/modules/runbooks/runbooks'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { RunbooksService } from '../services/runbooks.service'

import { RunbooksController } from './runbooks.controller'

const RUNBOOK_ID = '11111111-1111-4111-8111-111111111111'

const RUNBOOK = {
    id: RUNBOOK_ID,
    organizationId: 'org-1',
    projectId: null,
    serviceId: null,
    name: 'Recover API',
    description: '',
    enabled: true,
    triggerKind: 'manual',
    triggerConfig: {},
    approvalRequired: false,
    approverUserIds: [],
    dryRunDefault: false,
    retryLimit: 0,
    timeoutSeconds: 300,
    rowVersion: 1,
    createdBy: 'user-1',
    actions: [],
    warning: null,
    nextRunAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
}

function makeWorld(role: string | null) {
    const runbooks = {
        list: vi.fn(() => Effect.succeed({ data: [RUNBOOK] })),
        get: vi.fn(() => Effect.succeed(RUNBOOK)),
        create: vi.fn(() => Effect.succeed(RUNBOOK)),
        update: vi.fn(() => Effect.succeed(RUNBOOK)),
        remove: vi.fn(() => Effect.succeed({ deleted: true })),
        listActions: vi.fn(() => Effect.succeed({ data: [] })),
        replaceActions: vi.fn(() => Effect.succeed({ data: [] })),
        trigger: vi.fn(() =>
            Effect.succeed({
                ...RUNBOOK,
                id: 'run-1',
                runbookId: RUNBOOK_ID,
                status: 'queued',
                trigger: 'manual',
                dryRun: false,
                actor: { userId: 'user-1' },
                approvalId: null,
                startedAt: null,
                finishedAt: null,
                error: null,
                summary: {},
            })
        ),
        approve: vi.fn(() => Effect.succeed({})),
        reject: vi.fn(() => Effect.succeed({})),
        listRuns: vi.fn(() => Effect.succeed({ data: [] })),
        getRun: vi.fn(() => Effect.succeed({})),
        cancel: vi.fn(() => Effect.succeed({})),
    }
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: {
                      id: 'user-1',
                      role,
                      name: 'Ada Lovelace',
                      email: 'ada@example.test',
                  },
              } as unknown as UserSession)
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(Context.add(RunbooksService, runbooks as never)),
    }
    return { runbooks, context }
}

const controller = new RunbooksController()

describe('runbooks controller access', () => {
    it('refuses an anonymous caller with 401', async () => {
        const { runbooks, context } = makeWorld(null)

        await expect(
            call(controller.list(), { query: { limit: 50 } }, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(runbooks.list).not.toHaveBeenCalled()
    })

    it('refuses a non-platform role with 403', async () => {
        const { runbooks, context } = makeWorld('user')

        await expect(
            call(controller.list(), { query: { limit: 50 } }, { context })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(runbooks.list).not.toHaveBeenCalled()
    })

    it('lets an operator list and forwards the actor on create', async () => {
        const { runbooks, context } = makeWorld('operator')

        await expect(
            call(controller.list(), { query: { limit: 50 } }, { context })
        ).resolves.toEqual({ data: [RUNBOOK] })
        expect(runbooks.list).toHaveBeenCalledWith({ limit: 50 })

        const body: RunbookCreateBody = {
            name: 'Recover API',
            description: '',
            enabled: true,
            triggerKind: 'manual',
            triggerConfig: {},
            approvalRequired: false,
            approverUserIds: [],
            dryRunDefault: false,
            retryLimit: 0,
            timeoutSeconds: 300,
            actions: [],
        }
        await expect(
            call(controller.create(), body, { context })
        ).resolves.toEqual(RUNBOOK)
        expect(runbooks.create).toHaveBeenCalledWith(
            {
                userId: 'user-1',
                label: 'Ada Lovelace',
                role: 'operator',
                organizationIds: [],
            },
            body
        )
    })
})

describe('runbooks controller declarations', () => {
    const source = readFileSync(
        fileURLToPath(new URL('./runbooks.controller.ts', import.meta.url)),
        'utf8'
    )

    it('declares auth, platform role and one delegated access middleware on every procedure', () => {
        expect(source.match(/\.use\(requireAuth\(\)\)/g)).toHaveLength(13)
        expect(
            source.match(
                /\.use\(requirePlatformRole\(\[\.\.\.PLATFORM_OPERATOR_ROLES\]\)\)/g
            )
        ).toHaveLength(13)
        expect(
            source.match(/\.use\(accessDelegated\(DELEGATED\)\)/g)
        ).toHaveLength(13)
        expect(source).not.toContain('oc.route')
        expect(source).not.toContain('runbooksContract.systemTrigger')
        expect(source).toContain("['superAdmin', 'admin', 'operator'] as const")
    })
})
