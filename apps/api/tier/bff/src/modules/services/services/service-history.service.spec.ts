import { ORPCError } from '@orpc/client'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ProjectReadsPort } from '@/clients/service-clients.ports'
import {
    ScreenReadService,
    type ScreenReadServiceShape,
} from '@/modules/shared/services/screen-read.service'

import {
    ServiceManifestInvalidError,
    ServiceManifestStaleError,
} from '../services.errors'

import { ServiceHistoryService } from './service-history.service'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'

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

function makeService() {
    const plan = vi.fn((): Effect.Effect<unknown, unknown> =>
        Effect.succeed(PLAN)
    )
    const apply = vi.fn((): Effect.Effect<unknown, unknown> =>
        Effect.succeed(APPLIED)
    )
    const effect = { manifest: { plan, apply } }
    const port = { effect } as unknown as ProjectReadsPort['Service']
    const findService = vi.fn(() =>
        Effect.succeed({ id: SERVICE_ID, projectId: PROJECT_ID, name: 'api' })
    )
    const screen = { findService } as unknown as ScreenReadServiceShape

    return {
        service: provideTo(
            new ServiceHistoryService.live(),
            (program) =>
                program.pipe(
                    Effect.provideService(ProjectReadsPort, port),
                    Effect.provideService(ScreenReadService, screen)
                ) as Effect.Effect<unknown, unknown>
        ),
        plan,
        apply,
        findService,
    }
}

describe('ServiceHistoryService.previewManifestForService', () => {
    it('plans the parsed manifest with the project id and nothing else', async () => {
        const { service, plan } = makeService()

        const preview = await Effect.runPromise(
            service.previewManifestForService(SERVICE_ID, MANIFEST)
        )

        expect(plan).toHaveBeenCalledWith({
            params: { projectId: PROJECT_ID },
            body: { manifest: expect.objectContaining(PARSED_MANIFEST) },
        })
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

        expect(apply).toHaveBeenCalledWith({
            params: { projectId: PROJECT_ID },
            body: {
                manifest: expect.objectContaining(PARSED_MANIFEST),
                expectedPlanHash: 'plan-hash-1',
            },
        })
    })

    it('omits the plan hash when the caller did not approve one', async () => {
        const { service, apply } = makeService()

        await Effect.runPromise(
            service.applyManifestForService(SERVICE_ID, MANIFEST)
        )

        expect(apply).toHaveBeenCalledWith({
            params: { projectId: PROJECT_ID },
            body: { manifest: expect.objectContaining(PARSED_MANIFEST) },
        })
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
