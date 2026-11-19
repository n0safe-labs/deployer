import { Context, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import type { SafeHttpShape } from '@deployer/effect-infra'
import { EgressService } from '@deployer/shared/core/modules/egress/egress.service'

import { DeploymentProbePort } from '../deployment.ports'

import { DeploymentProbeService } from './deployment-probe.service'

type ProbePort = Context.Service.Shape<typeof DeploymentProbePort>
type Row = NonNullable<Awaited<ReturnType<ProbePort['findById']>>>

const DEPLOYMENT_ID = '11111111-1111-4111-8111-111111111111'

const row = (overrides: Partial<Row> = {}): Row => ({
    id: DEPLOYMENT_ID,
    serviceId: '22222222-2222-4222-8222-222222222222',
    triggeredBy: null,
    status: 'success',
    environment: 'production',
    environmentId: null,
    releaseManifest: null,
    sourceType: 'github',
    sourceConfig: null,
    buildStartedAt: '2026-11-17T10:00:00.000Z',
    buildCompletedAt: '2026-11-17T10:01:00.000Z',
    deployStartedAt: '2026-11-17T10:01:00.000Z',
    deployCompletedAt: '2026-11-17T10:02:00.000Z',
    containerName: null,
    containerImage: null,
    imageDigest: null,
    domainUrl: null,
    healthCheckUrl: 'https://app.example.test/health',
    errorMessage: null,
    phase: 'active',
    phaseProgress: 100,
    phaseMetadata: null,
    phaseUpdatedAt: new Date('2026-11-17T10:02:00.000Z'),
    observability: null,
    progress: null,
    connectivityStatus: null,
    metadata: null,
    createdAt: '2026-11-17T10:00:00.000Z',
    updatedAt: '2026-11-17T10:02:00.000Z',
    ...overrides,
})

/** The probe calls exactly these two methods, so the fake IS the port, typed. */
const repository = (
    deployment: Row | null,
    stored: unknown[]
): ProbePort => ({
    findById: () => Promise.resolve(deployment),
    recordHealthProbe: (_id, probe) => {
        stored.push(probe)
        return Promise.resolve(deployment)
    },
})

const http = (status: number): SafeHttpShape => ({
    request: (req) =>
        Effect.succeed({
            status,
            headers: {},
            body: new Uint8Array(),
            url: req.url,
        }),
})

const probe = (
    deployment: Row | null,
    options: {
        status?: number
        env?: { NODE_ENV?: string }
        stored?: unknown[]
    } = {}
) =>
    new DeploymentProbeService.live()
        .probe(DEPLOYMENT_ID)
        .pipe(
            Effect.provideService(
                DeploymentProbePort,
                repository(deployment, options.stored ?? [])
            ),
            Effect.provideService(
                EgressService,
                new EgressService.live(
                    options.env ?? { NODE_ENV: 'production' },
                    // No fake transport: the real `SafeHttp` applies the egress policy,
                    // which is what the private-address case must exercise.
                    options.status === undefined
                        ? undefined
                        : http(options.status)
                )
            )
        )

const run = (
    deployment: Row | null,
    options: Parameters<typeof probe>[1] = {}
) => Effect.runPromiseExit(probe(deployment, options))

describe('DeploymentProbeService', () => {
    /**
     * The whole reason the probe goes through `EgressService`: a recorded URL that
     * points inside the platform must not turn this endpoint into a port scanner.
     */
    it('refuses a private address instead of connecting', async () => {
        const exit = await run(
            row({ healthCheckUrl: 'http://10.1.2.3:8080/health' })
        )

        if (!Exit.isSuccess(exit)) throw new Error('a refusal is a result')
        expect(exit.value).toMatchObject({
            url: 'http://10.1.2.3:8080/health',
            ok: false,
            statusCode: null,
            refused: true,
        })
        expect(exit.value.error).not.toBeNull()
    })

    it('records a 2xx answer as observed evidence', async () => {
        const stored: unknown[] = []
        const exit = await run(row(), { status: 200, stored })

        if (!Exit.isSuccess(exit)) throw new Error('probe must not fail')
        expect(exit.value).toMatchObject({
            ok: true,
            statusCode: 200,
            refused: false,
            error: null,
        })
        // Stored, so the release record can show the last observation.
        expect(stored).toEqual([exit.value])
    })

    it('answers a non-2xx status without failing the call', async () => {
        const exit = await run(row(), { status: 503 })

        if (!Exit.isSuccess(exit)) throw new Error('probe must not fail')
        expect(exit.value).toMatchObject({
            ok: false,
            statusCode: 503,
            refused: false,
            error: 'HTTP 503',
        })
    })

    it('reports a missing URL as a non-observation, not a pass', async () => {
        const exit = await run(row({ healthCheckUrl: null }))

        if (!Exit.isSuccess(exit)) throw new Error('probe must not fail')
        expect(exit.value).toMatchObject({
            url: null,
            ok: false,
            refused: false,
        })
    })

    it('refuses an unknown deployment', async () => {
        const error = await Effect.runPromise(
            Effect.flip(probe(null))
        )
        expect(error).toMatchObject({ _tag: 'RuntimeNotFound' })
    })
})
