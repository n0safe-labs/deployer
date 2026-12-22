import { Context, Effect } from 'effect'

import {
    AppHealthNotificationPort,
    AppHealthProbePort,
    AppHealthReportPort,
    type AppHealthNotificationPortShape,
    type AppHealthProbePortShape,
    type AppHealthReportPortShape,
} from './runtime-app.health-probe.node-gateway'
import {
    InMemoryRuntimeAppHealthProbeRepository,
    RuntimeAppHealthProbeRepository,
} from './runtime-app.health-probe.repository'
import {
    RuntimeAppHealthProbeService,
    type RuntimeAppHealthProbeServiceOptions,
} from './runtime-app.health-probe.service'
import type {
    RuntimeAppHealthProbeRunRecord,
    RuntimeAppHealthProbeStateRecord,
    RuntimeAppHealthProbeTarget,
} from './runtime-app.health-probe.rules'

export const HP_NOW = new Date('2026-12-16T12:00:00.000Z')
export const HP_INTERVAL_MS = 60_000
export const HP_ORG_A = '44444444-4444-4444-8444-444444444444'
export const HP_ORG_B = '99999999-9999-4999-8999-999999999999'
export const HP_PROJECT = '33333333-3333-4333-8333-333333333333'
export const HP_ENV_ID = '55555555-5555-4555-8555-555555555555'
export const HP_SERVICE = '11111111-1111-4111-8111-111111111111'
export const HP_DEPLOYMENT = '22222222-2222-4222-8222-222222222222'

export function makeTarget(
    overrides: Partial<RuntimeAppHealthProbeTarget> = {}
): RuntimeAppHealthProbeTarget {
    return {
        deploymentId: HP_DEPLOYMENT,
        organizationId: HP_ORG_A,
        projectId: HP_PROJECT,
        serviceId: HP_SERVICE,
        environmentId: HP_ENV_ID,
        environment: 'production',
        nodeId: 'node-a',
        targetKind: 'deployment',
        deploymentStatus: 'success',
        healthCheckUrl: null,
        domainUrl: null,
        healthCheckPath: '/health',
        port: 8080,
        healthCheckScheme: 'http',
        healthCheckHost: '127.0.0.1',
        healthCheckPort: null,
        healthCheckMethod: 'GET',
        healthCheckExpectedStatus: null,
        healthCheckExpectedText: null,
        healthCheckCommand: null,
        ...overrides,
    }
}

export function makeState(
    overrides: Partial<RuntimeAppHealthProbeStateRecord> = {}
): RuntimeAppHealthProbeStateRecord {
    return {
        deploymentId: HP_DEPLOYMENT,
        organizationId: HP_ORG_A,
        projectId: HP_PROJECT,
        serviceId: HP_SERVICE,
        environment: 'production',
        nodeId: 'node-a',
        targetKind: 'deployment',
        status: 'unknown',
        consecutiveFailures: 0,
        consecutiveSuccesses: 0,
        failureThreshold: 3,
        recoveryThreshold: 2,
        lastProbeRunId: null,
        lastCheckedAt: null,
        lastTransitionAt: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        revision: 1,
        createdAt: HP_NOW,
        updatedAt: HP_NOW,
        ...overrides,
    }
}

export function makeProbeRun(
    overrides: Partial<RuntimeAppHealthProbeRunRecord> = {}
): RuntimeAppHealthProbeRunRecord {
    return {
        id: '12121212-1212-4121-8121-121212121212',
        organizationId: HP_ORG_A,
        projectId: HP_PROJECT,
        serviceId: HP_SERVICE,
        deploymentId: HP_DEPLOYMENT,
        environment: 'production',
        nodeId: 'node-a',
        targetKind: 'deployment',
        probeKind: 'node-admin',
        status: 'healthy',
        previousStatus: null,
        transition: 'first',
        reason: null,
        dependency: null,
        manualPath: null,
        durationMs: 5,
        checkedAt: HP_NOW,
        slotKey: '1',
        reportStatus: 'not_configured',
        reportError: null,
        notificationStatus: 'not_configured',
        notificationError: null,
        details: {},
        createdAt: HP_NOW,
        ...overrides,
    }
}

export type ProbeResultInput = Awaited<
    ReturnType<AppHealthProbePortShape['probe']>
>

export function makeHealthHarness(
    options: {
        readonly targets?: readonly RuntimeAppHealthProbeTarget[]
        readonly states?: readonly RuntimeAppHealthProbeStateRecord[]
        readonly runs?: readonly RuntimeAppHealthProbeRunRecord[]
        readonly service?: RuntimeAppHealthProbeServiceOptions
        readonly probePort?: AppHealthProbePortShape
        readonly reportPort?: AppHealthReportPortShape
        readonly notifyPort?: AppHealthNotificationPortShape
        readonly now?: Date
    } = {}
) {
    const repo = new InMemoryRuntimeAppHealthProbeRepository({
        targets: options.targets ?? [makeTarget()],
        states: options.states ?? [],
        runs: options.runs ?? [],
    })
    let now = options.now ?? HP_NOW
    const service = new RuntimeAppHealthProbeService.live({
        env: {},
        now: () => now,
        workerId: 'probe-worker',
        intervalMs: HP_INTERVAL_MS,
        ...options.service,
    })
    let context = Context.empty().pipe(
        Context.add(RuntimeAppHealthProbeRepository, repo)
    )
    if (options.probePort !== undefined) {
        context = context.pipe(
            Context.add(AppHealthProbePort, options.probePort)
        )
    }
    if (options.reportPort !== undefined) {
        context = context.pipe(
            Context.add(AppHealthReportPort, options.reportPort)
        )
    }
    if (options.notifyPort !== undefined) {
        context = context.pipe(
            Context.add(AppHealthNotificationPort, options.notifyPort)
        )
    }
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            (effect as Effect.Effect<A, E, never>).pipe(
                Effect.provide(context as never)
            )
        )
    return {
        repo,
        service,
        run,
        now: () => now,
        setNow: (date: Date) => {
            now = date
        },
    }
}
