import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    CanaryUpgradeRefused,
    type CanaryFailure,
} from './canary-upgrade.errors'
import {
    CanaryAgentPort,
    CanaryClockPort,
    CanaryProvisionerPort,
    CanarySoakPort,
    MigrationCompatibilityPreflightPort,
} from './canary-upgrade.ports'
import {
    CanaryUpgradeRepository,
    type CanaryUpgradeAgentStepRow,
    type CanaryUpgradeEventRow,
    type CanaryUpgradeRepositoryShape,
    type CanaryUpgradeRolloutRow,
    type CanaryUpgradeSigningKeyRow,
    type NewCanaryUpgradeAgentStep,
    type NewCanaryUpgradeEventInput,
    type NewCanaryUpgradeRollout,
    type NewCanaryUpgradeSigningKey,
} from './canary-upgrade.repository'
import { assertAgentLastOrder } from './canary-upgrade.rules'
import {
    CanaryUpgradeService,
    type CanaryAgentStepView,
    type CanaryUpgradePrepareInput,
    type CanaryUpgradeReport,
    type CanaryRolloutStatus,
} from './canary-upgrade.service'

import type {
    CanaryMigrationPreflightInput,
    CanaryMigrationPreflightResult,
    CanarySoakEvaluateInput,
    CanarySoakEvaluation,
} from './canary-upgrade.ports'

const BASE_TIME = '2026-12-22T10:00:00.000Z'

const previousTarget = {
    version: '1.0.0',
    channel: 'stable',
    manifestUrl: 'https://releases.example/1.0.0.json',
    manifestDigest: 'sha256:previous-target',
    agentImage: 'registry.example/agent:1.0.0',
    agentDigest: 'sha256:previous-agent',
    schemaGlobal: '0390',
    schemaLocal: 18,
    minAppVersion: '1.0.0',
    previousVersion: '0.9.0',
    rolloutId: 'rollout-previous',
    issuedAt: '2026-12-01T09:00:00.000Z',
    expiresAt: '2026-12-01T10:00:00.000Z',
}

function prepareInput(
    overrides: Partial<CanaryUpgradePrepareInput> = {}
): CanaryUpgradePrepareInput {
    return {
        targetVersion: '2.0.0',
        channel: 'stable',
        currentVersion: '1.0.0',
        previousVersion: '1.0.0',
        previousTarget,
        manifestUrl: 'https://releases.example/2.0.0.json',
        manifestDigest: 'sha256:target',
        agentImage: 'registry.example/agent:2.0.0',
        agentDigest: 'sha256:agent',
        schemaGlobal: '0391',
        schemaLocal: 19,
        minAppVersion: '1.0.0',
        agentIds: ['node-canary', 'node-b', 'node-a'],
        canaryNodeId: 'node-canary',
        soakMs: 60_000,
        ...overrides,
    }
}

type Runtime = ReturnType<typeof makeRuntime>

function makeRuntime() {
    let clockDate = new Date(BASE_TIME)
    const rollouts = new Map<string, CanaryUpgradeRolloutRow>()
    const steps = new Map<string, CanaryUpgradeAgentStepRow>()
    const events: CanaryUpgradeEventRow[] = []
    const signingKeys = new Map<string, CanaryUpgradeSigningKeyRow>()

    const preflightCalls: CanaryMigrationPreflightInput[] = []
    const soakCalls: CanarySoakEvaluateInput[] = []
    const calls: string[] = []
    const applyCalls: Array<{ version: string; rolloutId: string }> = []
    const rollbackReleaseCalls: Array<{ version: string }> = []
    const publishCalls: Array<{ nodeId: string; version: string }> = []
    const rollbackAgentCalls: Array<{
        nodeId: string
        previousVersion: string
    }> = []

    let preflightResult: CanaryMigrationPreflightResult = { ok: true }
    let soakResult: CanarySoakEvaluation = {
        status: 'within_budget',
        burnRate: 0.2,
        errorRate: 0.001,
        p95Ms: 120,
    }
    let applyFailure: CanaryUpgradeRefused | null = null

    const repository: CanaryUpgradeRepositoryShape = {
        createRollout(input: NewCanaryUpgradeRollout) {
            const row: CanaryUpgradeRolloutRow = {
                id: input.id,
                targetVersion: input.targetVersion,
                channel: input.channel,
                previousVersion: input.previousVersion ?? null,
                signedTargetJson: input.signedTargetJson as Record<
                    string,
                    unknown
                >,
                status: input.status ?? 'planned',
                canaryNodeId: input.canaryNodeId,
                soakStartedAt: input.soakStartedAt ?? null,
                soakEndsAt: input.soakEndsAt ?? null,
                preauthorizedRollbackJson: (input.preauthorizedRollbackJson ??
                    null) as Record<string, unknown> | null,
                preflightJson: input.preflightJson as Record<string, unknown>,
                rolloutOrderJson: {
                    canary: [...(input.rolloutOrderJson.canary ?? [])],
                    remaining: [...(input.rolloutOrderJson.remaining ?? [])],
                },
                failureCode: input.failureCode ?? null,
                failureReason: input.failureReason ?? null,
                soakMs: input.soakMs,
                createdAt: input.createdAt ?? clockDate.toISOString(),
                updatedAt: input.updatedAt ?? clockDate.toISOString(),
            }
            rollouts.set(row.id, row)
            return Effect.succeed(row)
        },
        findRollout(rolloutId: string) {
            return Effect.succeed(rollouts.get(rolloutId) ?? null)
        },
        latestRollout() {
            const rows = [...rollouts.values()].sort((a, b) =>
                b.updatedAt.localeCompare(a.updatedAt)
            )
            return Effect.succeed(rows[0] ?? null)
        },
        updateRollout(rolloutId: string, patch) {
            const existing = rollouts.get(rolloutId)
            if (existing === undefined) return Effect.succeed(null)
            const next = {
                ...existing,
                ...patch,
                updatedAt: patch.updatedAt ?? clockDate.toISOString(),
            } as CanaryUpgradeRolloutRow
            rollouts.set(rolloutId, next)
            return Effect.succeed(next)
        },
        upsertStep(input: NewCanaryUpgradeAgentStep) {
            const existing = steps.get(input.id)
            const next: CanaryUpgradeAgentStepRow = {
                id: input.id,
                rolloutId: input.rolloutId,
                nodeId: input.nodeId,
                wave: input.wave,
                status: input.status ?? 'pending',
                fromVersion: input.fromVersion ?? null,
                toVersion: input.toVersion,
                detail: input.detail ?? null,
                createdAt:
                    existing?.createdAt ??
                    input.createdAt ??
                    clockDate.toISOString(),
                updatedAt: input.updatedAt ?? clockDate.toISOString(),
            }
            steps.set(input.id, next)
            return Effect.succeed(next)
        },
        listSteps(rolloutId: string) {
            return Effect.succeed(
                [...steps.values()]
                    .filter((step) => step.rolloutId === rolloutId)
                    .sort(
                        (a, b) =>
                            a.createdAt.localeCompare(b.createdAt) ||
                            a.nodeId.localeCompare(b.nodeId)
                    )
            )
        },
        appendEvent(input: NewCanaryUpgradeEventInput) {
            const seq =
                events
                    .filter((event) => event.rolloutId === input.rolloutId)
                    .reduce((max, event) => Math.max(max, event.seq), 0) + 1
            const row: CanaryUpgradeEventRow = {
                id: input.id,
                rolloutId: input.rolloutId,
                seq,
                at: input.at,
                kind: input.kind,
                detailJson:
                    (input.detailJson as Record<string, unknown> | null) ??
                    null,
            }
            events.push(row)
            return Effect.succeed(row)
        },
        listEvents(rolloutId: string) {
            return Effect.succeed(
                events
                    .filter((event) => event.rolloutId === rolloutId)
                    .sort((a, b) => a.seq - b.seq)
            )
        },
        getSigningKey() {
            const active = [...signingKeys.values()].find(
                (key) => key.active === 1
            )
            return Effect.succeed(active ?? null)
        },
        createSigningKey(input: NewCanaryUpgradeSigningKey) {
            const row: CanaryUpgradeSigningKeyRow = {
                kid: input.kid,
                algorithm: input.algorithm ?? 'Ed25519',
                publicKeyJwkJson: input.publicKeyJwkJson as Record<
                    string,
                    unknown
                >,
                privateKeyPem: input.privateKeyPem,
                active: input.active ?? 1,
                createdAt: input.createdAt ?? clockDate.toISOString(),
            }
            signingKeys.set(row.kid, row)
            return Effect.succeed(row)
        },
        updateSigningKey(kid: string, patch) {
            const existing = signingKeys.get(kid)
            if (existing === undefined) return Effect.succeed(null)
            const next = { ...existing, ...patch } as CanaryUpgradeSigningKeyRow
            signingKeys.set(kid, next)
            return Effect.succeed(next)
        },
    }

    const clock = {
        now: () => clockDate,
    }

    const preflight = {
        check(input: CanaryMigrationPreflightInput) {
            preflightCalls.push(input)
            return Effect.succeed(preflightResult)
        },
    }

    const provisioner = {
        applyRelease(target: {
            readonly version: string
            readonly rolloutId: string
        }) {
            applyCalls.push({
                version: target.version,
                rolloutId: target.rolloutId,
            })
            calls.push(`provisioner:apply:${target.version}`)
            if (applyFailure !== null) return Effect.fail(applyFailure)
            return Effect.void
        },
        rollbackRelease(previous: { readonly version: string }) {
            rollbackReleaseCalls.push({ version: previous.version })
            calls.push(`provisioner:rollback:${previous.version}`)
            return Effect.void
        },
    }

    const agent = {
        publishTarget(input: {
            readonly nodeId: string
            readonly target: { readonly version: string }
        }) {
            publishCalls.push({
                nodeId: input.nodeId,
                version: input.target.version,
            })
            calls.push(`agent:publish:${input.nodeId}`)
            return Effect.void
        },
        rollbackAgent(input: {
            readonly nodeId: string
            readonly previousTarget: { readonly version: string }
        }) {
            rollbackAgentCalls.push({
                nodeId: input.nodeId,
                previousVersion: input.previousTarget.version,
            })
            calls.push(
                `agent:rollback:${input.nodeId}:${input.previousTarget.version}`
            )
            return Effect.void
        },
    }

    const soak = {
        evaluate(input: CanarySoakEvaluateInput) {
            soakCalls.push(input)
            calls.push(`soak:evaluate:${input.nodeId}`)
            return Effect.succeed(soakResult)
        },
    }

    const service = new CanaryUpgradeService.live()

    const run = <A, E>(effect: Effect.Effect<A, E, unknown>): Promise<A> =>
        Effect.runPromise(
            (effect as Effect.Effect<A, E, never>).pipe(
                Effect.provideService(CanaryUpgradeRepository, repository),
                Effect.provideService(CanaryProvisionerPort, provisioner),
                Effect.provideService(CanaryAgentPort, agent),
                Effect.provideService(CanarySoakPort, soak),
                Effect.provideService(
                    MigrationCompatibilityPreflightPort,
                    preflight
                ),
                Effect.provideService(CanaryClockPort, clock)
            )
        )

    return {
        service,
        run,
        repository,
        rollouts,
        steps,
        events,
        signingKeys,
        calls,
        applyCalls,
        rollbackReleaseCalls,
        publishCalls,
        rollbackAgentCalls,
        preflightCalls,
        soakCalls,
        setPreflight(result: CanaryMigrationPreflightResult) {
            preflightResult = result
        },
        setSoak(result: CanarySoakEvaluation) {
            soakResult = result
        },
        setApplyFailure(error: CanaryUpgradeRefused | null) {
            applyFailure = error
        },
        advance(ms: number) {
            clockDate = new Date(clockDate.getTime() + ms)
        },
        now: () => clockDate,
    }
}

function findStep(
    status: CanaryRolloutStatus,
    nodeId: string
): CanaryAgentStepView {
    const step = status.steps.find((entry) => entry.nodeId === nodeId)
    if (step === undefined) throw new Error(`step ${nodeId} not found`)
    return step
}

async function expectFailure<A>(
    routine: () => Promise<A>
): Promise<CanaryFailure> {
    let failure: unknown
    try {
        await routine()
    } catch (error) {
        failure = error
    }
    if (failure === undefined) throw new Error('expected failure')
    return failure as CanaryFailure
}

async function prepareAndStart(runtime: Runtime): Promise<string> {
    const prepared = await runtime.run(runtime.service.prepare(prepareInput()))
    if (prepared.rolloutId === null) throw new Error('missing rolloutId')
    await runtime.run(runtime.service.start({ rolloutId: prepared.rolloutId }))
    return prepared.rolloutId
}

async function driveToSoaking(runtime: Runtime): Promise<string> {
    const rolloutId = await prepareAndStart(runtime)
    for (const status of ['pulling', 'pulled', 'healthy'] as const) {
        await runtime.run(
            runtime.service.reportAgentStatus({
                rolloutId,
                nodeId: 'node-canary',
                status,
                version: '2.0.0',
            })
        )
    }
    return rolloutId
}

describe('CanaryUpgradeService', () => {
    it('reports idle before any rollout exists', async () => {
        const runtime = makeRuntime()
        await expect(runtime.run(runtime.service.status())).resolves.toEqual({
            status: 'idle',
            rolloutId: null,
            targetVersion: null,
            channel: null,
            previousVersion: null,
            canaryNodeId: null,
            soakStartedAt: null,
            soakEndsAt: null,
            failureCode: null,
            failureReason: null,
            steps: [],
        })
    })

    it('runs the happy path with control-plane first, one canary, soak, then remaining agents', async () => {
        const runtime = makeRuntime()
        const prepared = await runtime.run(
            runtime.service.prepare(prepareInput())
        )
        expect(prepared.status).toBe('planned')
        expect(prepared.rolloutId).not.toBeNull()
        const rolloutId = prepared.rolloutId!
        expect(runtime.preflightCalls).toEqual([
            {
                currentVersion: '1.0.0',
                targetVersion: '2.0.0',
                targetSchemaGlobal: '0391',
                targetSchemaLocal: 19,
                minAppVersion: '1.0.0',
            },
        ])
        expect(runtime.signingKeys.size).toBe(1)
        // Reusing prepare keeps the same persisted key.
        await runtime.run(runtime.service.prepare(prepareInput()))
        expect(runtime.signingKeys.size).toBe(1)

        const started = await runtime.run(runtime.service.start({ rolloutId }))
        expect(started.status).toBe('canary_published')
        expect(findStep(started, 'node-canary')).toMatchObject({
            wave: 'canary',
            status: 'target_published',
            fromVersion: '1.0.0',
            toVersion: '2.0.0',
        })
        expect(findStep(started, 'node-a').status).toBe('pending')
        expect(findStep(started, 'node-b').status).toBe('pending')
        expect(runtime.calls).toEqual([
            'provisioner:apply:2.0.0',
            'agent:publish:node-canary',
        ])

        const pulling = await runtime.run(
            runtime.service.reportAgentStatus({
                rolloutId,
                nodeId: 'node-canary',
                status: 'pulling',
                version: '2.0.0',
            })
        )
        expect(pulling.status).toBe('canary_published')
        await runtime.run(
            runtime.service.reportAgentStatus({
                rolloutId,
                nodeId: 'node-canary',
                status: 'pulled',
                version: '2.0.0',
            })
        )
        const soaking = await runtime.run(
            runtime.service.reportAgentStatus({
                rolloutId,
                nodeId: 'node-canary',
                status: 'healthy',
                version: '2.0.0',
            })
        )
        expect(soaking.status).toBe('canary_soaking')
        expect(soaking.soakStartedAt).toBe(BASE_TIME)
        expect(soaking.soakEndsAt).toBe('2026-12-22T10:01:00.000Z')
        expect(runtime.publishCalls.map((call) => call.nodeId)).toEqual([
            'node-canary',
        ])
        expect(runtime.soakCalls).toEqual([])

        // Still inside the soak: completing it is refused and no remaining agent is published.
        const early = await expectFailure(() =>
            runtime.run(runtime.service.completeSoak({ rolloutId }))
        )
        expect(early).toMatchObject({ code: 'SOAK_NOT_COMPLETE' })
        expect(runtime.publishCalls).toHaveLength(1)

        runtime.advance(60_000)
        const rolling = await runtime.run(
            runtime.service.completeSoak({ rolloutId })
        )
        expect(rolling.status).toBe('remaining_agents_rolling')
        expect(runtime.soakCalls).toEqual([
            {
                nodeId: 'node-canary',
                since: BASE_TIME,
                until: '2026-12-22T10:01:00.000Z',
            },
        ])
        expect(runtime.calls).toEqual([
            'provisioner:apply:2.0.0',
            'agent:publish:node-canary',
            'soak:evaluate:node-canary',
            'agent:publish:node-a',
            'agent:publish:node-b',
        ])
        expect(findStep(rolling, 'node-a').status).toBe('target_published')
        expect(findStep(rolling, 'node-b').status).toBe('target_published')

        await runtime.run(
            runtime.service.reportAgentStatus({
                rolloutId,
                nodeId: 'node-a',
                status: 'healthy',
                version: '2.0.0',
            })
        )
        const succeeded = await runtime.run(
            runtime.service.reportAgentStatus({
                rolloutId,
                nodeId: 'node-b',
                status: 'healthy',
                version: '2.0.0',
            })
        )
        expect(succeeded.status).toBe('succeeded')

        const eventLog = await runtime.run(
            runtime.repository.listEvents(rolloutId)
        )
        expect(() => assertAgentLastOrder(eventLog)).not.toThrow()
        expect(eventLog.map((event) => event.kind)).toEqual(
            expect.arrayContaining([
                'control_plane_applied',
                'canary_target_published',
                'soak_started',
                'soak_evaluated',
                'soak_passed',
                'remaining_targets_published',
                'succeeded',
            ])
        )
    })

    it.each([
        [
            'SCHEMA_BEHIND',
            'The target database schema is behind the current cluster schema.',
        ],
        ['SCHEMA_AHEAD', 'The cluster is ahead of the target schema.'],
        ['SCHEMA_INCOMPATIBLE', 'The schemas are incompatible.'],
    ] as const)(
        'refuses prepare on preflight %s without persisting a rollout',
        async (code, reason) => {
            const runtime = makeRuntime()
            runtime.setPreflight({ ok: false, code, reason })

            const failure = await expectFailure(() =>
                runtime.run(runtime.service.prepare(prepareInput()))
            )

            expect(failure).toMatchObject({ code, reason })
            expect(runtime.rollouts.size).toBe(0)
            expect(runtime.signingKeys.size).toBe(0)
        }
    )

    it('propagates the live preflight dependency refusal without persisting a rollout', async () => {
        const runtime = makeRuntime()
        const livePreflight = new MigrationCompatibilityPreflightPort.live()
        const effectiveRepository = runtime.repository
        const effect = new CanaryUpgradeService.live()
            .prepare(prepareInput())
            .pipe(
                Effect.provideService(
                    MigrationCompatibilityPreflightPort,
                    livePreflight
                ),
                Effect.provideService(
                    CanaryUpgradeRepository,
                    effectiveRepository
                ),
                Effect.provideService(CanaryClockPort, {
                    now: () => runtime.now(),
                })
            )

        const failure = await expectFailure(() => Effect.runPromise(effect))
        expect(failure).toMatchObject({
            code: 'dependency_missing',
            dependency: 'cluster-schema-compatibility',
        })
        expect(failure.publicData()).toMatchObject({
            code: 'dependency_missing',
            dependency: 'cluster-schema-compatibility',
        })
        expect(runtime.rollouts.size).toBe(0)
    })

    it('refuses prepare when previousVersion or previousTarget is missing', async () => {
        const runtime = makeRuntime()
        const failure = await expectFailure(() =>
            runtime.run(
                runtime.service.prepare(
                    prepareInput({
                        previousVersion: undefined,
                        previousTarget: undefined,
                    })
                )
            )
        )
        expect(failure).toMatchObject({ code: 'PREVIOUS_RELEASE_REQUIRED' })
        expect(runtime.rollouts.size).toBe(0)
        expect(runtime.preflightCalls).toEqual([])
    })

    it('refuses a tampered signed target before touching the provisioner', async () => {
        const runtime = makeRuntime()
        const prepared = await runtime.run(
            runtime.service.prepare(prepareInput())
        )
        const rolloutId = prepared.rolloutId!
        const row = runtime.rollouts.get(rolloutId)!
        const signed = row.signedTargetJson as Record<string, unknown>
        signed.version = '9.9.9'

        const failure = await expectFailure(() =>
            runtime.run(runtime.service.start({ rolloutId }))
        )

        expect(failure).toMatchObject({
            code: 'RELEASE_TARGET_SIGNATURE_INVALID',
        })
        expect(runtime.applyCalls).toEqual([])
        expect(runtime.publishCalls).toEqual([])
    })

    it('refuses an expired signed target before touching the provisioner', async () => {
        const runtime = makeRuntime()
        const prepared = await runtime.run(
            runtime.service.prepare(prepareInput())
        )
        const rolloutId = prepared.rolloutId!
        runtime.advance(20 * 60_000)

        const failure = await expectFailure(() =>
            runtime.run(runtime.service.start({ rolloutId }))
        )

        expect(failure).toMatchObject({ code: 'RELEASE_TARGET_EXPIRED' })
        expect(runtime.applyCalls).toEqual([])
        expect(runtime.publishCalls).toEqual([])
    })

    it('refuses a second start on the same rollout without re-applying', async () => {
        const runtime = makeRuntime()
        const rolloutId = await prepareAndStart(runtime)

        const failure = await expectFailure(() =>
            runtime.run(runtime.service.start({ rolloutId }))
        )

        expect(failure).toMatchObject({ code: 'ROLLOUT_CONFLICT' })
        expect(runtime.applyCalls).toHaveLength(1)
    })

    it('automatically rolls back (pre-authorized, no extra approval) when the SLO burn rate trips', async () => {
        const runtime = makeRuntime()
        const rolloutId = await driveToSoaking(runtime)
        runtime.advance(60_000)
        runtime.setSoak({
            status: 'burning',
            burnRate: 14.2,
            errorRate: 0.2,
            p95Ms: 900,
            detail: '5xx error budget exhausted',
        })

        const result = await runtime.run(
            runtime.service.completeSoak({ rolloutId })
        )

        expect(result.status).toBe('rolled_back')
        expect(result.failureCode).toBe('SLO_BURN_RATE_TRIPPED')
        expect(result.failureReason).toContain('burn rate')
        expect(runtime.rollbackReleaseCalls).toEqual([{ version: '1.0.0' }])
        expect(runtime.rollbackAgentCalls).toEqual([
            { nodeId: 'node-canary', previousVersion: '1.0.0' },
        ])
        expect(
            runtime.publishCalls.filter((call) => call.nodeId !== 'node-canary')
        ).toEqual([])
        expect(findStep(result, 'node-canary').status).toBe('rolled_back')
        expect(findStep(result, 'node-a').status).toBe('pending')
    })

    it('automatically rolls back when the SLO soak source is unknown or unavailable', async () => {
        const unknownRuntime = makeRuntime()
        const unknownRollout = await driveToSoaking(unknownRuntime)
        unknownRuntime.advance(60_000)
        unknownRuntime.setSoak({
            status: 'unknown',
            burnRate: null,
            errorRate: null,
            p95Ms: null,
            detail: 'no samples',
        })

        const unknownResult = await unknownRuntime.run(
            unknownRuntime.service.completeSoak({ rolloutId: unknownRollout })
        )
        expect(unknownResult.status).toBe('rolled_back')
        expect(unknownResult.failureCode).toBe('SLO_SOURCE_UNAVAILABLE')
        expect(unknownRuntime.rollbackReleaseCalls).toHaveLength(1)
        expect(unknownRuntime.rollbackAgentCalls).toHaveLength(1)

        const liveFailure = await expectFailure(() =>
            Effect.runPromise(new CanarySoakPort.live().evaluate())
        )
        expect(liveFailure).toMatchObject({
            code: 'dependency_missing',
            dependency: 'slo-telemetry',
        })
    })

    it('automatically rolls back when the canary agent reports failed', async () => {
        const runtime = makeRuntime()
        const rolloutId = await prepareAndStart(runtime)

        const result = await runtime.run(
            runtime.service.reportAgentStatus({
                rolloutId,
                nodeId: 'node-canary',
                status: 'failed',
                version: '2.0.0',
            })
        )

        expect(result.status).toBe('rolled_back')
        expect(result.failureCode).toBe('AGENT_HEALTH_FAILED')
        expect(runtime.rollbackReleaseCalls).toEqual([{ version: '1.0.0' }])
        expect(runtime.rollbackAgentCalls).toEqual([
            { nodeId: 'node-canary', previousVersion: '1.0.0' },
        ])
    })

    it('rolls back all published agents when a remaining agent reports failed', async () => {
        const runtime = makeRuntime()
        const rolloutId = await driveToSoaking(runtime)
        runtime.advance(60_000)
        await runtime.run(runtime.service.completeSoak({ rolloutId }))
        await runtime.run(
            runtime.service.reportAgentStatus({
                rolloutId,
                nodeId: 'node-a',
                status: 'healthy',
                version: '2.0.0',
            })
        )

        const result = await runtime.run(
            runtime.service.reportAgentStatus({
                rolloutId,
                nodeId: 'node-b',
                status: 'failed',
                version: '2.0.0',
            })
        )

        expect(result.status).toBe('rolled_back')
        expect(result.failureCode).toBe('AGENT_HEALTH_FAILED')
        expect(
            runtime.rollbackAgentCalls.map((call) => call.nodeId).sort()
        ).toEqual(['node-a', 'node-b', 'node-canary'])
        expect(findStep(result, 'node-a').status).toBe('rolled_back')
        expect(findStep(result, 'node-b').status).toBe('rolled_back')
        expect(findStep(result, 'node-canary').status).toBe('rolled_back')
    })

    it('refuses reporting an unknown agent or wrong wave ordering', async () => {
        const runtime = makeRuntime()
        const rolloutId = await prepareAndStart(runtime)

        const unknown = await expectFailure(() =>
            runtime.run(
                runtime.service.reportAgentStatus({
                    rolloutId,
                    nodeId: 'node-unknown',
                    status: 'healthy',
                    version: '2.0.0',
                })
            )
        )
        expect(unknown).toMatchObject({ code: 'AGENT_NOT_IN_ROLLOUT' })

        const wrongWave = await expectFailure(() =>
            runtime.run(
                runtime.service.reportAgentStatus({
                    rolloutId,
                    nodeId: 'node-a',
                    status: 'healthy',
                    version: '2.0.0',
                })
            )
        )
        expect(wrongWave).toMatchObject({ code: 'WAVE_ORDER_INVALID' })

        const wrongVersion = await expectFailure(() =>
            runtime.run(
                runtime.service.reportAgentStatus({
                    rolloutId,
                    nodeId: 'node-canary',
                    status: 'healthy',
                    version: '1.9.9',
                })
            )
        )
        expect(wrongVersion).toMatchObject({ code: 'VERSION_MISMATCH' })
    })

    it('refuses rollback when the pre-authorized rollback has expired', async () => {
        const runtime = makeRuntime()
        const prepared = await runtime.run(
            runtime.service.prepare(
                prepareInput({
                    rollbackAuthorizedAt: BASE_TIME,
                    rollbackExpiresAt: '2026-12-22T10:01:00.000Z',
                })
            )
        )
        const rolloutId = prepared.rolloutId!
        await runtime.run(runtime.service.start({ rolloutId }))
        runtime.advance(2 * 60_000)

        const failure = await expectFailure(() =>
            runtime.run(runtime.service.rollback({ rolloutId }))
        )

        expect(failure).toMatchObject({ code: 'ROLLBACK_AUTH_EXPIRED' })
        expect(runtime.rollbackReleaseCalls).toEqual([])
        expect(runtime.rollbackAgentCalls).toEqual([])
    })

    it('refuses rollback when the pre-authorized rollback was tampered with', async () => {
        const runtime = makeRuntime()
        const rolloutId = await prepareAndStart(runtime)
        const row = runtime.rollouts.get(rolloutId)!
        const auth = row.preauthorizedRollbackJson as Record<string, unknown>
        auth.previousVersion = '0.0.0'

        const failure = await expectFailure(() =>
            runtime.run(runtime.service.rollback({ rolloutId }))
        )

        expect(failure).toMatchObject({ code: 'ROLLBACK_AUTH_INVALID' })
        expect(runtime.rollbackReleaseCalls).toEqual([])
        expect(runtime.rollbackAgentCalls).toEqual([])
    })

    it('persists a report with steps, events, soak, failure and rollback metadata without leaking the signing private key', async () => {
        const runtime = makeRuntime()
        const rolloutId = await prepareAndStart(runtime)

        const report = (await runtime.run(
            runtime.service.report({ rolloutId })
        )) as CanaryUpgradeReport

        expect(report.rolloutId).toBe(rolloutId)
        expect(report.status).toBe('canary_published')
        expect(report.rolloutOrder).toEqual({
            canary: ['node-canary'],
            remaining: ['node-a', 'node-b'],
        })
        expect(report.rollbackAuthorization).toMatchObject({
            rolloutId,
            previousVersion: '1.0.0',
            previousTargetVersion: '1.0.0',
        })
        expect(report.signedTarget).toMatchObject({
            version: '2.0.0',
            channel: 'stable',
        })
        expect(report.events.map((event) => event.kind)).toEqual(
            expect.arrayContaining([
                'preflight_passed',
                'rollout_prepared',
                'control_plane_rolling',
                'control_plane_applied',
                'canary_target_published',
            ])
        )
        expect(report.failureCode).toBeNull()
        const serialized = JSON.stringify(report)
        expect(serialized).not.toContain('PRIVATE KEY')
        expect(serialized).not.toContain('privateKeyPem')
        expect(serialized).not.toContain('private_key_pem')

        const events = await runtime.run(
            runtime.service.listEvents({ rolloutId })
        )
        expect(events.map((event) => event.kind)).toEqual(
            report.events.map((event) => event.kind)
        )
    })

    it('fails the start cleanly when the provisioner refuses and leaves agents untouched', async () => {
        const runtime = makeRuntime()
        const prepared = await runtime.run(
            runtime.service.prepare(prepareInput())
        )
        const rolloutId = prepared.rolloutId!
        runtime.setApplyFailure(
            new CanaryUpgradeRefused({
                code: 'PROVISIONER_REFUSED',
                reason: 'provisioner unavailable',
                dependency: 'release-provisioner',
            })
        )

        const failure = await expectFailure(() =>
            runtime.run(runtime.service.start({ rolloutId }))
        )

        expect(failure).toMatchObject({ code: 'PROVISIONER_REFUSED' })
        expect(runtime.publishCalls).toEqual([])
        expect(runtime.rollouts.get(rolloutId)).toMatchObject({
            status: 'failed',
            failureCode: 'PROVISIONER_REFUSED',
        })
        expect([...runtime.steps.values()]).toEqual([])
    })

    it('live ports honestly refuse with dependency_missing and manualPath', async () => {
        const failure = await expectFailure(() =>
            Effect.runPromise(new CanaryProvisionerPort.live().applyRelease())
        )
        expect(failure).toMatchObject({ code: 'dependency_missing' })
        expect(failure.publicData()).toMatchObject({
            code: 'dependency_missing',
            dependency: 'release-provisioner',
            manualPath: expect.any(String),
        })

        expect(new CanaryClockPort.live().now()).toBeInstanceOf(Date)
    })
})
