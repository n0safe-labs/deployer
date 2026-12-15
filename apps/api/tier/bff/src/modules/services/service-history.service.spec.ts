import { ORPCError } from '@orpc/client'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    ProjectReadsPort,
    RuntimeReadsPort,
} from '@/clients/service-clients.clients.port'
import {
    ServiceManifestInvalidError,
    ServiceManifestStaleError,
    ServiceRevisionMissingError,
} from '@/modules/services/services.errors'
import {
    ScreenReadService,
    type ScreenReadServiceShape,
} from '@/shared/screen-read/services/screen-read.service'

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
type RedeployStatus = {
    serviceId: string
    environment: string
    environmentId: string
    needed: boolean
    currentHash: string
    deployedHash: string
    changes: { kind: 'config' | 'environment'; key: string }[]
    truncated: boolean
    deployedDeploymentId: string
    deployedAt: string
    reason: string
}
const REDEPLOY_STATUS: RedeployStatus = {
    serviceId: SERVICE_ID,
    environment: 'production',
    environmentId: ENVIRONMENT_ID,
    needed: false,
    currentHash: 'current-hash',
    deployedHash: 'deployed-hash',
    changes: [],
    truncated: false,
    deployedDeploymentId: DEPLOYMENT_ID,
    deployedAt: '2026-12-01T00:00:00.000Z',
    reason: 'The saved configuration matches the deployment in force',
}

const REVISION_ID = '55555555-5555-4555-8555-555555555555'
const CURRENT_REVISION_ID = '66666666-6666-4666-8666-666666666666'

/** The live deployment row the image row is enriched from. */
const DEPLOYMENT = {
    containerImage: 'registry.example/app:nginx-1.27',
    imageDigest: 'sha256:aaaa',
    releaseManifest: {
        environmentVariables: {
            MATCHED: { ref: 'env:MATCHED', hash: 'hash-matched' },
        },
    },
}

const RESTORE_PREVIEW = {
    targetRevisionId: REVISION_ID,
    currentRevisionId: CURRENT_REVISION_ID,
    resourceType: 'service',
    resourceId: SERVICE_ID,
    changes: [
        {
            path: 'port',
            kind: 'changed',
            redacted: false,
            before: 3000,
            after: 8080,
        },
    ],
    keys: [{ key: 'port', kind: 'changed' }],
    skippedSecrets: ['environmentVariables.TOKEN'],
}

type MakeServiceOptions = {
    status?: Omit<RedeployStatus, 'needed'> & {
        needed: boolean | null
    }
    deployment?: {
        containerImage: string | null
        imageDigest: string | null
        releaseManifest?: unknown
    } | null
    runtimeFails?: boolean
    configPlan?: typeof NO_DRIFT_PLAN | typeof REPOSITORY_DRIFT_PLAN
    environmentVariables?: Record<string, string>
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
    const revisions = vi.fn((): Effect.Effect<unknown, unknown> =>
        Effect.succeed({
            revisions: [
                {
                    id: REVISION_ID,
                    resourceType: 'service',
                    resourceId: SERVICE_ID,
                    operation: 'apply',
                    rollbackOf: null,
                    parentRevisionId: null,
                    snapshotHash: 'hash-1',
                    appliedAt: '2026-12-01T00:00:00.000Z',
                    appliedBy: 'user-1',
                },
            ],
        })
    )
    const restorePreview = vi.fn((): Effect.Effect<unknown, unknown> =>
        Effect.succeed(RESTORE_PREVIEW)
    )
    const restore = vi.fn((): Effect.Effect<unknown, unknown> =>
        Effect.succeed({
            revisionId: CURRENT_REVISION_ID,
            restoredRevisionId: REVISION_ID,
            resourceType: 'service',
            resourceId: SERVICE_ID,
            skippedSecrets: ['environmentVariables.TOKEN'],
            appliedAt: '2026-12-08T00:00:00.000Z',
            changes: RESTORE_PREVIEW.changes,
            keys: RESTORE_PREVIEW.keys,
        })
    )
    const effect = {
        manifest: { plan, apply },
        configRepo: { plan: configPlan, revisions, restorePreview, restore },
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
            environmentVariables: options.environmentVariables ?? {
                MATCHED: 'saved-value',
            },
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
        revisions,
        restorePreview,
        restore,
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
            keys: [{ key: 'MATCHED', state: 'unchanged', reason: null }],
            unknownReason: null,
        })
        expect(drift.notChecked).toEqual([])
        expect(drift.denied).toEqual([])
        // E07: the sealed key map is read even when nothing changed.
        expect(findById).toHaveBeenCalledWith({
            params: { id: DEPLOYMENT_ID },
        })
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
            keys: [
                {
                    key: 'MATCHED',
                    state: 'unknown',
                    reason: 'The running release could not be read, so saved environment keys are unknown.',
                },
            ],
            unknownReason:
                'The running release could not be read, so saved environment keys are unknown.',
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
        expect(drift.runtime.keys).toEqual([
            {
                key: 'MATCHED',
                state: 'unknown',
                reason: 'Select an environment to compare the running release.',
            },
        ])
        expect(drift.runtime.unknownReason).toBe(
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

    // ── E07 key classification ─────────────────────────────────────────────

    it('classifies saved keys against the sealed release by state, excluding environment-layer keys', async () => {
        const { service } = makeService({
            environmentVariables: {
                SAME: '1',
                CHANGED: '2',
                ADDED: '3',
                GHOST: '4',
            },
            status: {
                ...REDEPLOY_STATUS,
                needed: true,
                reason: 'Saved configuration differs from the deployment in force (3 changes)',
                changes: [
                    { kind: 'environment', key: 'CHANGED' },
                    { kind: 'environment', key: 'ADDED' },
                    { kind: 'environment', key: 'REMOVED' },
                ],
            },
            deployment: {
                containerImage: 'registry.example/app:nginx-1.27',
                imageDigest: 'sha256:aaaa',
                releaseManifest: {
                    environmentVariables: {
                        SAME: { ref: 'env:SAME', hash: 'hash-same-secret' },
                        CHANGED: {
                            ref: 'env:CHANGED',
                            hash: 'hash-changed-secret',
                        },
                        REMOVED: {
                            ref: 'env:REMOVED',
                            hash: 'hash-removed-secret',
                        },
                        INHERITED: {
                            ref: 'env:INHERITED',
                            hash: 'hash-inherited-secret',
                        },
                    },
                },
            },
        })

        const drift = await Effect.runPromise(
            service.drift(SERVICE_ID, ENVIRONMENT_ID)
        )

        expect(drift.runtime.keys).toEqual([
            { key: 'ADDED', state: 'added', reason: null },
            { key: 'CHANGED', state: 'changed', reason: null },
            {
                key: 'GHOST',
                state: 'unknown',
                reason: 'The sealed release does not report this saved key and the runtime does not report it changed, so its state is unknown.',
            },
            { key: 'REMOVED', state: 'removed', reason: null },
            { key: 'SAME', state: 'unchanged', reason: null },
        ])
        // INHERITED is sealed-only and not reported changed: excluded, noted.
        expect(drift.runtime.reason).toContain(
            'they belong to the environment layer and are excluded'
        )
        expect(drift.runtime.unknownReason).not.toBeNull()
        // States only: no sealed hash and no saved value ever leaves.
        const serialized = JSON.stringify(drift.runtime.keys)
        expect(serialized).not.toContain('hash-same-secret')
        expect(serialized).not.toContain('hash-changed-secret')
        expect(serialized).not.toContain('saved-value')
    })

    it('marks every saved key unknown when there is no sealed manifest', async () => {
        const { service } = makeService({
            environmentVariables: { TOKEN: 'saved-value' },
            status: {
                ...REDEPLOY_STATUS,
                needed: true,
                changes: [{ kind: 'environment', key: 'TOKEN' }],
            },
            deployment: {
                containerImage: 'registry.example/app:nginx-1.27',
                imageDigest: 'sha256:aaaa',
                releaseManifest: null,
            },
        })

        const drift = await Effect.runPromise(
            service.drift(SERVICE_ID, ENVIRONMENT_ID)
        )

        expect(drift.runtime.keys).toEqual([
            {
                key: 'TOKEN',
                state: 'unknown',
                reason: 'The deployment in force has no sealed environment manifest, so saved environment keys are unknown.',
            },
        ])
        expect(drift.runtime.unknownReason).toContain('no sealed')
    })

    it('marks every saved key unknown when needed is null', async () => {
        const { service } = makeService({
            environmentVariables: { TOKEN: 'saved-value' },
            status: {
                ...REDEPLOY_STATUS,
                needed: null,
                changes: [],
                reason: 'The deployment in force has no sealed config to compare',
            },
        })

        const drift = await Effect.runPromise(
            service.drift(SERVICE_ID, ENVIRONMENT_ID)
        )

        expect(drift.runtime.keys).toEqual([
            {
                key: 'TOKEN',
                state: 'unknown',
                reason: 'The deployment in force has no sealed config to compare',
            },
        ])
        expect(drift.runtime.unknownReason).toBe(
            'The deployment in force has no sealed config to compare'
        )
    })

    it('does not draw unreported keys as unchanged when the change list is truncated', async () => {
        const { service } = makeService({
            environmentVariables: { CHANGED: '1', SAME: '2' },
            status: {
                ...REDEPLOY_STATUS,
                needed: true,
                truncated: true,
                changes: [{ kind: 'environment', key: 'CHANGED' }],
                reason: 'Saved configuration differs (50+ changes)',
            },
            deployment: {
                containerImage: 'registry.example/app:nginx-1.27',
                imageDigest: 'sha256:aaaa',
                releaseManifest: {
                    environmentVariables: {
                        CHANGED: { ref: 'env:CHANGED', hash: 'hash-changed' },
                        SAME: { ref: 'env:SAME', hash: 'hash-same' },
                    },
                },
            },
        })

        const drift = await Effect.runPromise(
            service.drift(SERVICE_ID, ENVIRONMENT_ID)
        )

        expect(drift.runtime.keys).toEqual([
            { key: 'CHANGED', state: 'changed', reason: null },
            {
                key: 'SAME',
                state: 'unknown',
                reason: 'The runtime change list is truncated, so keys it does not report are unknown rather than unchanged.',
            },
        ])
        expect(drift.runtime.unknownReason).toContain('truncated')
    })
})

describe('ServiceHistoryService.restorePreview / restoreRevision (E07)', () => {
    it('passes the project restore preview through, guarded to this service', async () => {
        const { service, restorePreview } = makeService()

        const preview = await Effect.runPromise(
            service.restorePreview(SERVICE_ID, REVISION_ID)
        )

        expect(restorePreview).toHaveBeenCalledWith({
            revisionId: REVISION_ID,
        })
        expect(preview).toEqual(RESTORE_PREVIEW)
    })

    it('refuses a revision that does not belong to this service', async () => {
        const { service, restorePreview } = makeService()
        const missing = '99999999-9999-4999-8999-999999999999'

        const error = await Effect.runPromise(
            service
                .restorePreview(SERVICE_ID, missing)
                .pipe(Effect.catch((cause) => Effect.succeed(cause)))
        )

        expect(error).toBeInstanceOf(ServiceRevisionMissingError)
        expect(restorePreview).not.toHaveBeenCalled()
    })

    it('extends the restore result with the changes and keys it made', async () => {
        const { service } = makeService()

        const restored = await Effect.runPromise(
            service.restoreRevision(SERVICE_ID, REVISION_ID)
        )

        expect(restored.changes).toEqual(RESTORE_PREVIEW.changes)
        expect(restored.keys).toEqual(RESTORE_PREVIEW.keys)
        expect(restored.skippedSecrets).toEqual(['environmentVariables.TOKEN'])
    })
})
