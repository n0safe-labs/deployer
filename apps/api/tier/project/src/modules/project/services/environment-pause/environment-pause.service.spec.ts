import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
import { recordConfigRevision } from '@/modules/config-history/record'

/**
 * The real `record.ts` pulls `ConfigHistoryService`, whose import chain is
 * broken by the parallel service refactor (a missing `env-secrets` index).
 * Mock the one function this service calls; its ledger behaviour is the
 * config-history spec's own.
 */
vi.mock('@/modules/config-history/record', async () => {
    const { Effect } = await import('effect')
    return { recordConfigRevision: vi.fn(() => Effect.void) }
})

import {
    EnvironmentStateConflict,
    ResourceNotFound,
} from '../../domain/project/project.errors'
import { ProjectStore } from '../../repositories/project.repository'

import {
    ENVIRONMENT_PAUSE_CONSEQUENCE,
    EnvironmentPauseService,
    pauseTransition,
    resumeTransition,
} from './environment-pause.service'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = 'user-1'

const runningEnvironment = {
    id: ENVIRONMENT_ID,
    projectId: PROJECT_ID,
    name: 'staging',
    isActive: true,
    status: 'healthy',
    pausedAt: null,
    pausedBy: null,
    pausedStatus: null,
}

function setup(environment: Record<string, unknown> = runningEnvironment) {
    let current: Record<string, unknown> = { ...environment }
    const updateEnvironment = vi.fn(
        (id: string, patch: Record<string, unknown>) =>
            Effect.succeed({ ...current, ...patch, id })
    )
    const store = {
        findById: vi.fn(() =>
            Effect.succeed({ id: PROJECT_ID, ownerId: USER_ID })
        ),
        findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
        findEnvironmentById: vi.fn(() => Effect.succeed(current)),
        updateEnvironment,
    }
    const recordConfig = vi.mocked(recordConfigRevision)
    recordConfig.mockClear()
    const recordActivity = vi.fn(() =>
        Effect.succeed({ id: '33333333-3333-4333-8333-333333333333' })
    )

    const applyPatch = (patch: Record<string, unknown>) => {
        current = { ...current, ...patch }
    }

    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(ProjectStore, store as never),
                Effect.provideService(ActivityRecorder, {
                    record: recordActivity,
                } as never)
            ) as Effect.Effect<A, E>
        )

    // The store fake returns the patch merged over its row, as the real
    // writer returns the updated row; track it for the assertions below.
    updateEnvironment.mockImplementation((id, patch) => {
        applyPatch(patch)
        return Effect.succeed({ ...current, id })
    })

    const service = EnvironmentPauseService.live
    return {
        run,
        service,
        store,
        updateEnvironment,
        recordConfig,
        recordActivity,
    }
}

describe('EnvironmentPauseService', () => {
    it('pauses: captures the prior status, stamps the pause, audits both ways', async () => {
        const {
            run,
            service,
            updateEnvironment,
            recordConfig,
            recordActivity,
        } = setup()

        const state = await run(
            service.pause(PROJECT_ID, ENVIRONMENT_ID, USER_ID)
        )

        expect(updateEnvironment).toHaveBeenCalledOnce()
        const patch = updateEnvironment.mock.calls[0]?.[1]
        if (patch === undefined) {
            throw new Error('expected environment update patch')
        }
        expect(patch).toMatchObject({
            isActive: false,
            status: 'inactive',
            pausedStatus: 'healthy',
            pausedBy: USER_ID,
        })
        expect(patch.pausedAt).toBeInstanceOf(Date)
        expect(state).toMatchObject({
            environmentId: ENVIRONMENT_ID,
            name: 'staging',
            isActive: false,
            status: 'inactive',
            pausedStatus: 'healthy',
            pausedBy: USER_ID,
        })
        expect(state.pausedAt).toBeTypeOf('string')
        expect(recordConfig).toHaveBeenCalledOnce()
        expect(recordActivity).toHaveBeenCalledWith(
            expect.objectContaining({
                projectId: PROJECT_ID,
                actorKind: 'user',
                actorId: USER_ID,
                kind: 'environment_paused',
                resourceKind: 'environment',
                resourceId: ENVIRONMENT_ID,
                resourceLabel: 'staging',
                href: '/settings/environments',
                detail: ENVIRONMENT_PAUSE_CONSEQUENCE,
            })
        )
    })

    it('refuses to pause an already-paused environment with the typed code in the message', async () => {
        const { run, service, updateEnvironment } = setup({
            ...runningEnvironment,
            isActive: false,
            status: 'inactive',
            pausedStatus: 'healthy',
        })

        const error = await run(
            service.pause(PROJECT_ID, ENVIRONMENT_ID, USER_ID)
        ).catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(EnvironmentStateConflict)
        expect((error as EnvironmentStateConflict).publicMessage()).toContain(
            'environment_already_paused'
        )
        expect((error as EnvironmentStateConflict).code).toBe(
            'environment_already_paused'
        )
        expect(updateEnvironment).not.toHaveBeenCalled()
    })

    it('resumes: restores the captured status and clears the stamp', async () => {
        const { run, service, updateEnvironment, recordActivity } = setup({
            ...runningEnvironment,
            isActive: false,
            status: 'inactive',
            pausedAt: new Date('2026-12-14T00:00:00.000Z'),
            pausedBy: USER_ID,
            pausedStatus: 'healthy',
        })

        const state = await run(
            service.resume(PROJECT_ID, ENVIRONMENT_ID, USER_ID)
        )

        expect(updateEnvironment).toHaveBeenCalledWith(
            ENVIRONMENT_ID,
            expect.objectContaining({
                isActive: true,
                status: 'healthy',
                pausedAt: null,
                pausedBy: null,
                pausedStatus: null,
            })
        )
        expect(state).toMatchObject({
            isActive: true,
            status: 'healthy',
            pausedAt: null,
            pausedBy: null,
            pausedStatus: null,
        })
        expect(recordActivity).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'environment_resumed' })
        )
    })

    it('refuses to resume a running environment with the typed code in the message', async () => {
        const { run, service, updateEnvironment } = setup()

        const error = await run(
            service.resume(PROJECT_ID, ENVIRONMENT_ID, USER_ID)
        ).catch((cause: unknown) => cause)

        expect(error).toBeInstanceOf(EnvironmentStateConflict)
        expect((error as EnvironmentStateConflict).publicMessage()).toContain(
            'environment_not_paused'
        )
        expect(updateEnvironment).not.toHaveBeenCalled()
    })

    it('resumes a legacy toggle-paused environment to the derived pending status', async () => {
        const { run, service } = setup({
            ...runningEnvironment,
            isActive: false,
            status: 'inactive',
            pausedAt: null,
            pausedBy: null,
            pausedStatus: null,
        })

        const state = await run(
            service.resume(PROJECT_ID, ENVIRONMENT_ID, USER_ID)
        )

        expect(state.status).toBe('pending')
        expect(state.isActive).toBe(true)
    })

    it('refuses an environment that belongs to another project', async () => {
        const { run, service } = setup({
            ...runningEnvironment,
            projectId: '99999999-9999-4999-8999-999999999999',
        })

        await expect(
            run(service.pause(PROJECT_ID, ENVIRONMENT_ID, USER_ID))
        ).rejects.toBeInstanceOf(ResourceNotFound)
    })

    it('reads the current pause state without writing', async () => {
        const { run, service, updateEnvironment } = setup({
            ...runningEnvironment,
            isActive: false,
            status: 'inactive',
            pausedAt: new Date('2026-12-14T00:00:00.000Z'),
            pausedBy: USER_ID,
            pausedStatus: 'error',
        })

        const state = await run(
            service.getState(PROJECT_ID, ENVIRONMENT_ID, USER_ID)
        )

        expect(state).toMatchObject({
            isActive: false,
            status: 'inactive',
            pausedAt: '2026-12-14T00:00:00.000Z',
            pausedBy: USER_ID,
            pausedStatus: 'error',
        })
        expect(updateEnvironment).not.toHaveBeenCalled()
    })
})

describe('pause/resume transitions (pure)', () => {
    const env = {
        id: ENVIRONMENT_ID,
        name: 'qa',
        isActive: true,
        status: 'updating',
        pausedAt: null,
        pausedBy: null,
        pausedStatus: null,
    }

    it('pause captures the status and stamps the requester', () => {
        const now = new Date('2026-12-14T12:00:00.000Z')
        const transition = pauseTransition(env, USER_ID, now)

        expect(transition.ok).toBe(true)
        if (transition.ok) {
            expect(transition.patch).toMatchObject({
                isActive: false,
                status: 'inactive',
                pausedStatus: 'updating',
                pausedBy: USER_ID,
                pausedAt: now,
            })
            expect(transition.state.pausedAt).toBe(now.toISOString())
        }
    })

    it('pause of a paused environment is the typed conflict', () => {
        const transition = pauseTransition({ ...env, isActive: false }, USER_ID)

        expect(transition).toMatchObject({
            ok: false,
            code: 'environment_already_paused',
        })
    })

    it('resume of a running environment is the typed conflict', () => {
        expect(resumeTransition(env)).toMatchObject({
            ok: false,
            code: 'environment_not_paused',
        })
    })
})
