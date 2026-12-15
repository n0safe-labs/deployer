import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'
import { TemplateClientsPort } from '@/modules/template/template.clients.port'

import { ProjectsWriteService } from '../../projects/services/projects-write.service'
import { TemplateService } from '../../template/services/template.service'
import { GuidedDependencyError } from '../onboarding.errors'
import {
    OnboardingFactsPort,
    OnboardingGuidedPort,
    OnboardingProbesPort,
    OnboardingStorePort,
    type OnboardingFacts,
    type ProgressRecord,
    type ProgressUpsert,
    type SweepInsert,
    type SweepRecord,
} from '../onboarding.ports'

import { OnboardingService } from './onboarding.service'

const actor = { userId: 'user-1', organizationId: 'org-1' }
const now = new Date('2026-12-13T10:00:00.000Z')

const emptyFacts: OnboardingFacts = {
    project: null,
    deployedService: null,
    firstSuccessfulRelease: null,
    verifiedAttachedDomain: null,
    anyDomain: false,
    alertRule: null,
    backupScheduleOn: false,
    invitation: null,
    unverified: [],
}

/** An in-memory store fake: the upsert is the resume contract, so it is kept honest. */
function fakeStore(initial?: ProgressRecord) {
    let progress: ProgressRecord | null = initial ?? null
    const sweeps: SweepRecord[] = []
    const store = {
        loadProgress: () => Effect.succeed(progress),
        upsertProgress: (input: ProgressUpsert) =>
            Effect.sync(() => {
                progress = {
                    id: 'progress-1',
                    organizationId: input.organizationId,
                    userId: input.userId,
                    status: input.status,
                    projectId: input.projectId,
                    serviceId: input.serviceId,
                    environmentId: input.environmentId,
                    sampleTemplateRef: input.sampleTemplateRef,
                    steps: [...input.steps],
                    lastError: input.lastError,
                    completedAt: input.completedAt,
                    dismissedAt: input.dismissedAt,
                    rowVersion: (progress?.rowVersion ?? 0) + 1,
                    updatedAt: now,
                }
                return progress
            }),
        latestSweep: () => Effect.succeed(sweeps[sweeps.length - 1] ?? null),
        insertSweep: (input: SweepInsert) =>
            Effect.sync(() => {
                const record: SweepRecord = {
                    id: `sweep-${String(sweeps.length + 1)}`,
                    overall: input.overall,
                    items: [...input.items],
                    startedAt: input.startedAt,
                    finishedAt: input.finishedAt,
                }
                sweeps.push(record)
                return record
            }),
        progress: () => progress,
        sweeps,
    }
    return store
}

type Store = ReturnType<typeof fakeStore>

function provide<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    deps: {
        readonly store: Store
        readonly facts?: OnboardingFacts
        readonly guided?: import('../onboarding.ports').OnboardingGuided
        readonly probes?: import('../onboarding.ports').OnboardingProbes
    }
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(OnboardingStorePort, deps.store),
            Effect.provideService(OnboardingFactsPort, {
                facts: () => Effect.succeed(deps.facts ?? emptyFacts),
            }),
            Effect.provideService(
                OnboardingGuidedPort,
                deps.guided ?? guidedFake()
            ),
            Effect.provideService(
                OnboardingProbesPort,
                deps.probes ?? probesFake()
            ),
            Effect.provideService(DatabasePort, { db: {} } as never),
            Effect.provideService(TemplateService, {} as never),
            Effect.provideService(TemplateClientsPort, {} as never),
            Effect.provideService(ProjectsWriteService, {} as never),
            Effect.provideService(ProjectReadsPort, {} as never)
        ) as Effect.Effect<A, E>
    )
}

function guidedFake(
    overrides: Partial<import('../onboarding.ports').OnboardingGuided> = {}
) {
    return {
        findSampleTemplate: () =>
            Effect.succeed({
                templateId: 'template-1',
                key: 'uptime-kuma',
                name: 'Uptime Kuma',
                version: '2.0.0',
                ref: 'uptime-kuma@2.0.0',
            }),
        createProject: (input: { readonly name: string }) =>
            Effect.succeed({ id: 'project-1', name: input.name }),
        installSample: () =>
            Effect.succeed({ serviceId: 'service-1', environmentId: null }),
        ensureEnvironment: () => Effect.succeed({ id: 'environment-1' }),
        ...overrides,
    }
}

function probesFake(
    overrides: Partial<import('../onboarding.ports').OnboardingProbes> = {}
) {
    const pass = (evidence: string) =>
        Effect.succeed({ status: 'pass' as const, evidence })
    return {
        apiReady: () => pass('ready'),
        database: () => pass('SELECT 1 answered'),
        ingressDashboard: () => pass('HTTP 200'),
        firstAdmin: () => pass('superAdmin exists'),
        backgroundWorkers: () => pass('fresh heartbeat'),
        ...overrides,
    }
}

function service() {
    return new OnboardingService.live({
        now: () => now,
        dashboardUrl: () => 'http://web.deployer.localhost',
    })
}

const completedProjectRecord: ProgressRecord = {
    id: 'progress-1',
    organizationId: 'org-1',
    userId: 'user-1',
    status: 'in_progress',
    projectId: 'project-9',
    serviceId: null,
    environmentId: null,
    sampleTemplateRef: null,
    steps: [
        {
            id: 'create_project',
            status: 'completed',
            detail: 'Created project "First project" (project-9).',
        },
        { id: 'create_service_from_sample', status: 'pending', detail: null },
        { id: 'create_environment', status: 'pending', detail: null },
    ],
    lastError: null,
    completedAt: null,
    dismissedAt: null,
    rowVersion: 3,
    updatedAt: now,
}

describe('guided first project', () => {
    it('skips a completed step and reuses its id instead of recreating', async () => {
        const store = fakeStore(completedProjectRecord)
        const createProject = vi.fn(guidedFake().createProject)
        const state = await provide(
            service().runGuidedStep(actor, 'create_environment'),
            { store, guided: guidedFake({ createProject }) }
        )
        expect(createProject).not.toHaveBeenCalled()
        expect(state.guided.projectId).toBe('project-9')
        expect(state.guided.serviceId).toBe('service-1')
        expect(state.guided.environmentId).toBe('environment-1')
        expect(state.guided.status).toBe('completed')
        expect(state.guideCompleted).toBe(true)
        expect(state.guided.completedAt).toBe(now.toISOString())
    })

    it('records a mid-guide failure and resumes from the failed step', async () => {
        const store = fakeStore()
        const createProject = vi.fn(guidedFake().createProject)
        let installs = 0
        const installSample = vi.fn(() => {
            installs += 1
            return installs === 1
                ? Effect.fail(
                      new GuidedDependencyError({
                          stepId: 'create_service_from_sample',
                          dependency: 'the template service',
                          reason: 'engine unavailable',
                          manualPath:
                              'create the service manually from the Templates screen (/templates)',
                      })
                  )
                : Effect.succeed({
                      serviceId: 'service-1',
                      environmentId: null,
                  })
        })

        await expect(
            provide(
                service().runGuidedStep(actor, 'create_service_from_sample'),
                {
                    store,
                    guided: guidedFake({ createProject, installSample }),
                }
            )
        ).rejects.toBeInstanceOf(GuidedDependencyError)

        const stopped = store.progress()
        expect(stopped?.status).toBe('in_progress')
        expect(stopped?.projectId).toBe('project-1')
        expect(stopped?.steps[1]?.status).toBe('failed')
        expect(stopped?.lastError).toContain('the template service')

        const state = await provide(
            service().runGuidedStep(actor, 'create_environment'),
            { store, guided: guidedFake({ createProject, installSample }) }
        )
        // The project was created once; the resume reused it.
        expect(createProject).toHaveBeenCalledTimes(1)
        expect(state.guided.status).toBe('completed')
        expect(state.guideCompleted).toBe(true)
        expect(state.guided.lastError).toBeNull()
        expect(state.guided.steps[1]?.status).toBe('completed')
    })

    it('reuses the environment the sample install created', async () => {
        const store = fakeStore()
        const ensureEnvironment = vi.fn(guidedFake().ensureEnvironment)
        const state = await provide(
            service().runGuidedStep(actor, 'create_environment'),
            {
                store,
                guided: guidedFake({
                    installSample: () =>
                        Effect.succeed({
                            serviceId: 'service-1',
                            environmentId: 'environment-7',
                        }),
                    ensureEnvironment,
                }),
            }
        )
        expect(ensureEnvironment).not.toHaveBeenCalled()
        expect(state.guided.environmentId).toBe('environment-7')
        expect(state.guideCompleted).toBe(true)
        expect(state.eligibleForGuide).toBe(false)
    })

    it('is not eligible when a project already exists, and blocks nothing', async () => {
        const store = fakeStore()
        const state = await provide(service().state(actor), {
            store,
            facts: {
                ...emptyFacts,
                project: { id: 'project-1', name: 'Existing' },
            },
        })
        expect(state.eligibleForGuide).toBe(false)
        expect(state.guideCompleted).toBe(false)
    })

    it('dismissal is recorded and the guide never reopens', async () => {
        const store = fakeStore()
        const dismissed = await provide(service().dismissGuide(actor), {
            store,
        })
        expect(dismissed.guided.status).toBe('dismissed')
        expect(dismissed.eligibleForGuide).toBe(false)

        const createProject = vi.fn(guidedFake().createProject)
        const after = await provide(
            service().runGuidedStep(actor, 'create_project'),
            { store, guided: guidedFake({ createProject }) }
        )
        expect(createProject).not.toHaveBeenCalled()
        expect(after.guided.status).toBe('dismissed')
    })
})

describe('health sweep run', () => {
    it('persists every run and answers the latest from the store', async () => {
        const store = fakeStore()
        const report = await provide(service().runHealthSweep(actor), {
            store,
        })
        expect(report.overall).toBe('pass')
        expect(report.id).toBe('sweep-1')
        expect(report.items).toHaveLength(5)
        expect(store.sweeps).toHaveLength(1)
        expect(store.sweeps[0]?.overall).toBe('pass')

        const state = await provide(service().state(actor), { store })
        expect(state.healthSweep?.id).toBe('sweep-1')
    })

    it('fails the run when a probe fails and says so in the evidence', async () => {
        const store = fakeStore()
        const report = await provide(service().runHealthSweep(actor), {
            store,
            probes: probesFake({
                database: () =>
                    Effect.succeed({
                        status: 'fail',
                        evidence: 'SELECT 1 failed',
                    }),
            }),
        })
        expect(report.overall).toBe('fail')
        const database = report.items.find(
            (item) => item.id === 'database_reachable_migrated'
        )
        expect(database?.status).toBe('fail')
        expect(database?.fix.command).not.toBeNull()
    })

    it('is unknown when a probe cannot answer', async () => {
        const store = fakeStore()
        const report = await provide(service().runHealthSweep(actor), {
            store,
            probes: probesFake({
                ingressDashboard: () =>
                    Effect.succeed({
                        status: 'unknown',
                        evidence: 'DASHBOARD_URL is not configured',
                    }),
            }),
        })
        expect(report.overall).toBe('unknown')
    })
})
