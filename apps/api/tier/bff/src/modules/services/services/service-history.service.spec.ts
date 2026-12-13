import { ORPCError } from '@orpc/client'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    ProjectReadsPort,
    RuntimeReadsPort,
} from '@/clients/service-clients.clients.port'
import {
    ScreenReadService,
    type ScreenReadServiceShape,
} from '@/shared/screen-read/services/screen-read.service'

import {
    ServiceManifestInvalidError,
    ServiceManifestStaleError,
} from '../services.errors'

import { ServiceHistoryService } from './service-history.service'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const ENVIRONMENT_ID = '33333333-3333-4333-8333-333333333333'
const DEPLOYMENT_ID = '44444444-4444-4444-8444-444444444444'

/** The minimum the manifest schema accepts: a version and a project name. */
const MANIFEST = `apiVersion: deployer/v1
project:
  name: Acme
`

/** The minimal manifest as `Bun.YAML.parse` + the schema defaults produce it. */
const PARSED_MANIFEST = {
    apiVersion: 'deployer/v1',
    project: { name: 'Acme' },
}

const PLAN = {
    projectId: PROJECT_ID,
    manifestHash: 'manifest-hash-1',
    planHash: 'plan-hash-1',
    noop: false,
    summary: {
        create: 1,
        update: 0,
        unchanged: 0,
        remove: 0,
        manual: 0,
        errors: 0,
    },
    changes: [
        {
            entity: 'service',
            name: 'api',
            action: 'create',
            fields: [{ field: 'image', from: null, to: 'nginx:alpine' }],
        },
    ],
    issues: [{ path: 'services[0]', message: 'A note', severity: 'warning' }],
    /** Never part of the preview answer: the screen is a diff, not a config dump. */
    resolvedConfig: { project: {}, services: {} },
    dynamicEnvironment: [],
    preview: null,
}

const APPLIED = {
    projectId: PROJECT_ID,
    manifestHash: 'manifest-hash-1',
    planHash: 'plan-hash-1',
    appliedAt: '2026-12-08T00:00:00.000Z',
    applied: [],
    skipped: [],
    issues: [],
}

/** A config-repo plan with nothing for this service to report. */
const NO_DRIFT_PLAN = {
    errors: [],
    projects: [{ projectId: PROJECT_ID, changes: [] }],
}

/** A config-repo plan that updates the service behind the screen. */
const REPOSITORY_DRIFT_PLAN = {
    errors: [],
    projects: [
        {
            projectId: PROJECT_ID,
            changes: [
                {
                    entity: 'service',
                    name: 'api',
                    action: 'update',
                    fields: [{ field: 'port', from: '3000', to: '8080' }],
                },
            ],
        },
    ],
}

/** PROJ-030's answer for one environment, as the runtime returns it. */
const REDEPLOY_STATUS = {
    serviceId: SERVICE_ID,
    environment: 'production',
    environmentId: ENVIRONMENT_ID,
    needed: false,
    currentHash: 'current-hash',
    deployedHash: 'deployed-hash',
    changes: [] as { kind: 'config' | 'environment'; key: string }[],
    truncated: false,
    deployedDeploymentId: DEPLOYMENT_ID,
    deployedAt: '2026-12-01T00:00:00.000Z',
    reason: 'The saved configuration matches the deployment in force',
}

/** The live deployment row the image row is enriched from. */
const DEPLOYMENT = {
    containerImage: 'registry.example/app:nginx-1.27',
    imageDigest: 'sha256:aaaa',
}

type MakeServiceOptions = {
    status?: typeof REDEPLOY_STATUS
    deployment?: typeof DEPLOYMENT | null
    runtimeFails?: boolean
    configPlan?: typeof NO_DRIFT_PLAN | typeof REPOSITORY_DRIFT_PLAN
}

function makeService(options: MakeServiceOptions = {}) {
    const plan = vi.fn((): Effect.Effect<unknown, unknown> =>
        Effect.succeed(PLAN)
    )
    const apply = vi.fn((): Effect.Effect<unknown, unknown> =>
        Effect.succeed(APPLIED)
    )
    const configPlan = vi.fn((): Effect.Effect<unknown, unknown> =>
        Effect.succeed(options.configPlan ?? NO_DRIFT_PLAN)
    )
    const redeployStatus = vi.fn((): Effect.Effect<unknown, unknown> =>
        options.runtimeFails === true
            ? Effect.fail(new Error('runtime unavailable'))
            : Effect.succeed(options.status ?? REDEPLOY_STATUS)
    )
    const findById = vi.fn((): Effect.Effect<unknown, unknown> =>
        Effect.succeed(
            options.deployment === undefined ? DEPLOYMENT : options.deployment
        )
    )
    const effect = {
        manifest: { plan, apply },
        configRepo: { plan: configPlan },
        deployment: { redeployStatus, findById },
    }
    const port = { effect } as unknown as ProjectReadsPort['Service']
    const runtimePort = { effect } as unknown as RuntimeReadsPort['Service']
    const findService = vi.fn(() =>
        Effect.succeed({
            id: SERVICE_ID,
            projectId: PROJECT_ID,
            name: 'api',
            providerConfig: { image: 'nginx:1.27' },
        })
    )
    const screen = { findService } as unknown as ScreenReadServiceShape

    return {
        service: provideTo(new ServiceHistoryService.live(), (program) =>
            program.pipe(
                Effect.provideService(ProjectReadsPort, port),
                Effect.provideService(RuntimeReadsPort, runtimePort),
                Effect.provideService(ScreenReadService, screen)
            )
        ),
        plan,
        apply,
        configPlan,
        redeployStatus,
        findById,
        findService,
    }
}

describe('ServiceHistoryService.previewManifestForService', () => {
    it('plans the parsed manifest with the project id and nothing else', async () => {
        const { service, plan } = makeService()

        const preview = await Effect.runPromise(
            service.previewManifestForService(SERVICE_ID, MANIFEST)
        )

        expect(plan).toHaveBeenCalledWith(
            expect.objectContaining({
                params: { projectId: PROJECT_ID },
                body: {
                    manifest: expect.objectContaining(
                        PARSED_MANIFEST
                    ) as unknown,
                },
            })
        )
        expect(preview).toEqual({
            manifestHash: 'manifest-hash-1',
            planHash: 'plan-hash-1',
            noop: false,
            summary: PLAN.summary,
            changes: PLAN.changes,
            issues: PLAN.issues,
        })
    })

    it('never leaks the resolved config, dynamic environment or preview', async () => {
        const { service } = makeService()

        const preview = await Effect.runPromise(
            service.previewManifestForService(SERVICE_ID, MANIFEST)
        )

        expect(preview).not.toHaveProperty('resolvedConfig')
        expect(preview).not.toHaveProperty('dynamicEnvironment')
        expect(preview).not.toHaveProperty('preview')
    })

    it('refuses invalid YAML before calling the project service', async () => {
        const { service, plan } = makeService()

        const error = await Effect.runPromise(
            service
                .previewManifestForService(SERVICE_ID, 'project: [')
                .pipe(Effect.catch((cause) => Effect.succeed(cause)))
        )

        expect(error).toBeInstanceOf(ServiceManifestInvalidError)
        expect(plan).not.toHaveBeenCalled()
    })

    it('refuses YAML that is not a deployer manifest before calling the project service', async () => {
        const { service, plan } = makeService()

        const error = await Effect.runPromise(
            service
                .previewManifestForService(SERVICE_ID, 'hello: world\n')
                .pipe(Effect.catch((cause) => Effect.succeed(cause)))
        )

        expect(error).toBeInstanceOf(ServiceManifestInvalidError)
        expect(plan).not.toHaveBeenCalled()
    })
})

describe('ServiceHistoryService.applyManifestForService', () => {
    it('forwards the approved plan hash to the project service', async () => {
        const { service, apply } = makeService()

        await Effect.runPromise(
            service.applyManifestForService(SERVICE_ID, MANIFEST, 'plan-hash-1')
        )

        expect(apply).toHaveBeenCalledWith(
            expect.objectContaining({
                params: { projectId: PROJECT_ID },
                body: {
                    manifest: expect.objectContaining(
                        PARSED_MANIFEST
                    ) as unknown,
                    expectedPlanHash: 'plan-hash-1',
                },
            })
        )
    })

    it('omits the plan hash when the caller did not approve one', async () => {
        const { service, apply } = makeService()

        await Effect.runPromise(
            service.applyManifestForService(SERVICE_ID, MANIFEST)
        )

        expect(apply).toHaveBeenCalledWith(
            expect.objectContaining({
                params: { projectId: PROJECT_ID },
                body: {
                    manifest: expect.objectContaining(
                        PARSED_MANIFEST
                    ) as unknown,
                },
            })
        )
    })

    it('maps the owner CONFLICT to the BFF stale-manifest error', async () => {
        const { service, apply } = makeService()
        apply.mockReturnValue(
            Effect.fail(
                new ORPCError('CONFLICT', {
                    message:
                        'The plan changed since it was approved (expectedPlanHash mismatch).',
                })
            )
        )

        const error = await Effect.runPromise(
            service
                .applyManifestForService(SERVICE_ID, MANIFEST, 'stale-hash')
                .pipe(Effect.catch((cause) => Effect.succeed(cause)))
        )

        expect(error).toBeInstanceOf(ServiceManifestStaleError)
        expect(error).toHaveProperty('kind', 'conflict')
        expect((error as ServiceManifestStaleError).publicMessage()).toBe(
            'The manifest changed since it was previewed. Preview it again and re-approve the new diff.'
        )
    })

    it('re-raises a non-conflict owner failure unchanged', async () => {
        const { service, apply } = makeService()
        const failure = new ORPCError('FORBIDDEN', {
            message: 'You may not apply this manifest.',
        })
        apply.mockReturnValue(Effect.fail(failure))

        const error = await Effect.runPromise(
            service
                .applyManifestForService(SERVICE_ID, MANIFEST)
                .pipe(Effect.catch((cause) => Effect.succeed(cause)))
        )

        expect(error).toBe(failure)
    })
})

describe('ServiceHistoryService.drift', () => {
    it('reports no drift when the release in force matches the saved config', async () => {
        const { service, findById } = makeService()

        const drift = await Effect.runPromise(
            service.drift(SERVICE_ID, ENVIRONMENT_ID)
        )

        expect(drift.repository).toEqual([])
        expect(drift.runtime).toEqual({
            items: [],
            environment: { id: ENVIRONMENT_ID, name: 'production' },
            needed: false,
            truncated: false,
            reason: 'The saved configuration matches the deployment in force',
        })
        expect(drift.notChecked).toEqual([])
        expect(drift.denied).toEqual([])
        expect(findById).not.toHaveBeenCalled()
    })

    it('maps an environment change to one runtime row', async () => {
        const { service } = makeService({
            status: {
                ...REDEPLOY_STATUS,
                needed: true,
                changes: [{ kind: 'environment', key: 'API_TOKEN' }],
                reason: 'Saved configuration differs from the deployment in force (1 change)',
            },
        })

        const drift = await Effect.runPromise(
            service.drift(SERVICE_ID, ENVIRONMENT_ID)
        )

        expect(drift.runtime.items).toHaveLength(1)
        expect(drift.runtime.items[0]).toMatchObject({
            id: 'runtime:environment:API_TOKEN',
            kind: 'environment',
            setting: 'API_TOKEN',
            declared: 'Saved value',
            running: 'Release in force',
        })
        expect(drift.runtime.needed).toBe(true)
    })

    it('maps a non-image config change to one config row', async () => {
        const { service } = makeService({
            status: {
                ...REDEPLOY_STATUS,
                needed: true,
                changes: [{ kind: 'config', key: 'port' }],
            },
        })

        const drift = await Effect.runPromise(
            service.drift(SERVICE_ID, ENVIRONMENT_ID)
        )

        expect(drift.runtime.items).toHaveLength(1)
        expect(drift.runtime.items[0]).toMatchObject({
            id: 'runtime:config:port',
            kind: 'config',
            setting: 'port',
            declared: 'Saved value',
            running: 'Release in force',
        })
        expect(drift.runtime.items.some((row) => row.kind === 'image')).toBe(
            false
        )
    })

    it('maps the image path to ONE image row with the live deployment image', async () => {
        const { service, findById } = makeService({
            status: {
                ...REDEPLOY_STATUS,
                needed: true,
                changes: [
                    {
                        kind: 'config',
                        key: 'source.customData.containerImage',
                    },
                ],
            },
            deployment: {
                containerImage: 'registry.example/app:nginx-1.27@sha256:aaaa',
                imageDigest: 'sha256:aaaa',
            },
        })

        const drift = await Effect.runPromise(
            service.drift(SERVICE_ID, ENVIRONMENT_ID)
        )

        expect(drift.runtime.items).toHaveLength(1)
        expect(drift.runtime.items[0]).toMatchObject({
            id: 'runtime:image',
            kind: 'image',
            setting: 'Image',
            declared: 'nginx:1.27',
        })
        expect(drift.runtime.items[0]?.running).toContain('sha256:aaaa')
        // The image is ONE row, never an image row plus a config row.
        expect(
            drift.runtime.items.filter((row) => row.kind === 'config')
        ).toHaveLength(0)
        expect(findById).toHaveBeenCalledWith({
            params: { id: DEPLOYMENT_ID },
        })
    })

    it('names runtime as not checked when its read fails, keeping repository drift', async () => {
        const { service } = makeService({
            runtimeFails: true,
            configPlan: REPOSITORY_DRIFT_PLAN,
        })

        const drift = await Effect.runPromise(
            service.drift(SERVICE_ID, ENVIRONMENT_ID)
        )

        expect(drift.runtime).toEqual({
            items: [],
            environment: null,
            needed: null,
            truncated: false,
            reason: null,
        })
        expect(drift.notChecked).toContain('runtime')
        expect(drift.repository).toHaveLength(1)
        expect(drift.repository[0]?.setting).toBe('port')
    })

    it('does not call the runtime when no environment was selected', async () => {
        const { service, redeployStatus } = makeService()

        const drift = await Effect.runPromise(service.drift(SERVICE_ID))

        expect(redeployStatus).not.toHaveBeenCalled()
        expect(drift.runtime.items).toEqual([])
        expect(drift.runtime.needed).toBeNull()
        expect(drift.runtime.reason).toBe(
            'Select an environment to compare the running release.'
        )
        expect(drift.notChecked).toEqual([])
    })

    it('maps a repository update plan change to a repository row', async () => {
        const { service } = makeService({ configPlan: REPOSITORY_DRIFT_PLAN })

        const drift = await Effect.runPromise(
            service.drift(SERVICE_ID, ENVIRONMENT_ID)
        )

        expect(drift.repository).toHaveLength(1)
        expect(drift.repository[0]).toMatchObject({
            id: 'api:port',
            setting: 'port',
            declared: '8080',
            running: '3000',
            note: 'Declared in the repository; the running service differs.',
        })
        expect(drift.repository[0]?.detectedAt).toEqual(expect.any(String))
        expect(drift.runtime.items).toEqual([])
    })
})
