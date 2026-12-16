import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import {
    AccessPolicy,
    assertAccessDeclared,
    auditController,
} from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { DeploymentService } from '../services/deployment/deployment.service'

import { DeploymentController } from './deployment.controller'

/**
 * `requireAuth` is stubbed — a real session lookup needs the whole auth stack (better-auth, the database, a request) —
 * while the access declarations are the real ones, so the tests exercise the chain production runs.
 */
const auth = vi.hoisted(() => ({ requireAuth: vi.fn() }))

vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares')
            >()
        const { os } = await import('@orpc/server')
        auth.requireAuth.mockImplementation(() =>
            os.$context().middleware(({ next }) => next())
        )
        return { ...actual, requireAuth: auth.requireAuth }
    }
)

const policy = {
    store: {
        capabilities: () => Promise.resolve({ permissions: [], sources: [] }),
    },
    mode: 'off',
} as const

const FORBIDDEN = new Error('FORBIDDEN')

const deployments = {
    assertReadAccess: vi.fn(() => Effect.fail(FORBIDDEN)),
    uploadBundle: vi.fn(() => Effect.fail(FORBIDDEN)),
    upsertTemplateProvenance: vi.fn(() => Effect.succeed({})),
}

const call = <T>(implementation: unknown, input: unknown) =>
    callProcedure<T>(implementation, input, {
        auth: {
            isLoggedIn: true,
            session: { id: 's1' },
            user: { id: 'stranger', role: 'user' },
        },
        request: { headers: { 'x-correlation-id': 'c-1' } },
        ...effectContext(
            Context.empty().pipe(
                Context.add(AccessPolicy, policy as never),
                Context.add(CurrentActor, Actor.user('stranger', 'user', 's1')),
                Context.add(DeploymentService, deployments as never)
            )
        ),
    })

const ID = '00000000-0000-4000-8000-000000000001'

const controller = new DeploymentController()

describe('DeploymentController authorization', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    /**
     * A deployment is project data. The service resolves the project beside the rows; every read must route through it,
     * so a non-member is refused before a row is returned (`SEC-010`, `DEPLOY-089`).
     */
    const reads: [string, () => unknown, unknown][] = [
        ['list', () => controller.list(), { query: {} }],
        [
            'listServicePreviews',
            () => controller.listServicePreviews(),
            { params: { serviceId: ID } },
        ],
        ['findById', () => controller.findById(), { params: { id: ID } }],
        [
            'getLogs',
            () => controller.getLogs(),
            { params: { id: ID }, query: { limit: 10, offset: 0 } },
        ],
        [
            'stream',
            () => controller.stream(),
            { params: { id: ID }, query: { replay: false } },
        ],
        [
            'streamService',
            () => controller.streamService(),
            { params: { serviceId: ID }, query: { replay: false } },
        ],
        [
            'streamQuery',
            () => controller.streamQuery(),
            { query: { deploymentId: ID, replay: false } },
        ],
        ['streamsList', () => controller.streamsList(), { query: {} }],
        [
            'streamFindById',
            () => controller.streamFindById(),
            { params: { id: ID } },
        ],
        [
            'getTemplateProvenance',
            () => controller.getTemplateProvenance(),
            { params: { id: ID } },
        ],
        [
            'getCompiledPlanSnapshot',
            () => controller.getCompiledPlanSnapshot(),
            { params: { snapshotId: ID } },
        ],
        [
            'getCompiledPlanSnapshotByRun',
            () => controller.getCompiledPlanSnapshotByRun(),
            { params: { runId: ID } },
        ],
        [
            'queueFindJobById',
            () => controller.queueFindJobById(),
            { params: { jobId: ID } },
        ],
        ['queueListJobs', () => controller.queueListJobs(), { query: {} }],
        [
            'getExecutionCheckpoint',
            () => controller.getExecutionCheckpoint(),
            { params: { id: ID } },
        ],
        [
            'getExecutionCheckpointByRun',
            () => controller.getExecutionCheckpointByRun(),
            { params: { runId: ID } },
        ],
    ]

    it.each(reads)(
        'refuses a non-member on %s before returning data',
        async (_name, implementation, input) => {
            await expect(call(implementation(), input)).rejects.toThrow(
                'FORBIDDEN'
            )
            expect(deployments.assertReadAccess).toHaveBeenCalledTimes(1)
        }
    )

    it('scopes a provenance write to the deployment it changes', async () => {
        await expect(
            call(controller.upsertTemplateProvenance(), {
                params: { id: ID },
                body: {
                    deploymentId: ID,
                    templates: [
                        {
                            kind: 'deploy',
                            templateId: ID,
                            version: '1.0.0',
                            scope: 'project',
                            source: 'template',
                            appliedLayer: 'project',
                            resolvedFromLayers: [],
                            overridePatch: null,
                            digest: null,
                        },
                    ],
                },
            })
        ).rejects.toThrow('FORBIDDEN')

        expect(deployments.assertReadAccess).toHaveBeenCalledTimes(1)
        expect(deployments.upsertTemplateProvenance).not.toHaveBeenCalled()
    })

    it('refuses an upload to a service the caller may not deploy to', async () => {
        const file = new File([new Uint8Array([1, 2, 3])], 'bundle.zip')

        await expect(
            call(controller.uploadBundle(), { file, serviceId: ID })
        ).rejects.toThrow('FORBIDDEN')

        expect(deployments.uploadBundle).toHaveBeenCalledWith(
            expect.objectContaining({ serviceId: ID, file }),
            'stranger',
            null
        )
    })

    it('declares access on every user procedure it mounts', () => {
        const audit = auditController(new DeploymentController(), 'deployment')
        // Peer-only procedures declare `requireSystemActor`, which is an access
        // declaration — they are NOT ledger entries (a ledger names procedures that
        // declare nothing).
        const { violations, stale } = assertAccessDeclared(audit)

        expect(violations).toEqual([])
        expect(stale).toEqual([])
        // Nine procedures added since the 74-procedure baseline: getPassport,
        // replay, rollbackFromManifest, scalePreview, compareImageUpdate,
        // getDeploymentTimeline, compareDeploymentTimelines,
        // getRedeploySourcePlan, redeployFromSource, updateRetryPolicy.
        expect(audit.declared).toHaveLength(84)
        // DEPLOY-081: the deploy hook is the one route with no session; its token is
        // the credential, so the declaration is `accessPublic` and must say why.
        expect(audit.publicSurface.map((entry) => entry.path)).toEqual([
            'deployment.deployHook',
        ])
    })
})
