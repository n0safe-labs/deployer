import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    RUNTIME_RUNNER_KINDS,
    deploymentBuilderKindSchema,
    deploymentRunnerKindSchema,
    runtimeRunnerOptionsSchema,
} from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import {
    STANDARD_DOMAIN_HTTP_STATUS,
    STANDARD_DOMAIN_ORPC_CODE,
} from '@deployer/orpc-utils'
import { deploymentTriggerInputSchema } from '@deployer/runtime-contracts/modules/deployment/crud'
import { SwarmCluster } from '@deployer/swarm'

import { RuntimeConflict } from '../../core/runtime.errors'
import { ComposeRuntimeRunner } from '../runners/compose/compose-runtime-runner.service'
import { DockerRuntimeRunner } from '../runners/docker/docker-runtime-runner.service'
import { KubernetesRuntimeRunner } from '../runners/kubernetes/kubernetes-runtime-runner/kubernetes-runtime-runner.service'
import { NomadRuntimeRunner } from '../runners/nomad/nomad-runtime-runner/nomad-runtime-runner.service'
import { RuntimeRunnerRegistry } from '../runners/runtime-runner-registry.service'
import { SwarmRuntimeRunner } from '../runners/swarm/swarm-runtime-runner.service'
import { provideTo, run } from '../runners/testing'

import type { DeploymentRuntimeRunner } from '../runners/runtime-runner.interface'

/**
 * DEPLOY-123 — contract surface vs the real registries and enums.
 *
 * The route walk (`src/contract-surface.spec.ts`) proves a procedure has a handler. It cannot
 * see whether the KIND a procedure names has an executor, whether every catalog entry exists
 * in the enum the runtime parses, or whether an error the contract promises can ever be thrown.
 * Those are the three ways this surface drifted before (`swarm` rejected by the trigger
 * contract while the registry ran it, a 409 documented and never thrown), so each is asserted
 * here instead of being re-read by a human.
 */
const DEPLOYMENT_ROOT = import.meta.dirname
const RUNTIME_SRC = path.resolve(DEPLOYMENT_ROOT, '../..')

function productionSources(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue
        const next = path.join(dir, entry.name)
        if (entry.isDirectory()) {
            productionSources(next, out)
        } else if (
            entry.name.endsWith('.ts') &&
            !entry.name.includes('.spec.') &&
            !entry.name.includes('.test.')
        ) {
            out.push(next)
        }
    }
    return out
}

const runtimeSources = productionSources(RUNTIME_SRC)
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n')

// ─── every kind that can be named has an executor ───────────────────────────

function fakeRunner(runnerType: DeploymentRuntimeRunner['runnerType']) {
    // The parity walk only asks WHICH runner answered, so the fake reports a
    // workload that converged with nothing verified: no route applied and no
    // endpoint probe ("the container is up", the neutral health-gate mode).
    const verifiedAt = '2024-01-01T00:00:00.000Z'
    const executeRuntime = vi.fn(() =>
        Effect.succeed({
            containerId: runnerType,
            containerName: runnerType,
            containerImage: runnerType,
            routeVerification: {
                applied: false,
                syncResult: {
                    configId: '',
                    configName: runnerType,
                    action: 'skipped',
                    message: 'parity fake: no route was synced',
                    syncedAt: null,
                },
                healthSummary: null,
                attempts: 0,
                verifiedAt,
            },
            healthGate: {
                passed: true,
                mode: 'container_running' as const,
                containerId: runnerType,
                healthCheckUrl: null,
                healthCheckPath: null,
                maxRetries: 0,
                retryIntervalMs: 0,
                verifiedAt,
            },
        })
    )
    return {
        runnerType,
        executeRuntime,
    } satisfies DeploymentRuntimeRunner
}

const executionInput = {
    deployment: {
        deploymentId: 'deployment-1',
        serviceId: 'service-1234567890',
        deploymentContainerName: null,
        deploymentContainerImage: 'ghcr.io/repo/image:latest',
        healthCheckUrl: null,
    },
    artifact: {
        containerImage: null,
        containerName: null,
        artifactDigest: null,
        artifactSizeBytes: null,
        buildLogsUrl: null,
    },
    healthGateConfig: { maxRetries: 1, retryIntervalMs: 100 },
}

const registry = provideTo(new RuntimeRunnerRegistry.live(), (effect) =>
    effect.pipe(
        Effect.provideService(
            DockerRuntimeRunner,
            fakeRunner('docker') as never
        ),
        Effect.provideService(SwarmRuntimeRunner, fakeRunner('swarm') as never),
        Effect.provideService(
            ComposeRuntimeRunner,
            fakeRunner('docker_compose') as never
        ),
        Effect.provideService(
            KubernetesRuntimeRunner,
            fakeRunner('kubernetes') as never
        ),
        Effect.provideService(NomadRuntimeRunner, fakeRunner('nomad') as never),
        Effect.provideService(DockerEngine, {} as never),
        Effect.provideService(SwarmCluster, {
            assertClusterReady: () => Effect.fail(new Error('no swarm')),
        } as never)
    )
)

describe('runner vocabulary parity (DEPLOY-123)', () => {
    it('uses one runner list: the SSOT, the union members and the state machine', () => {
        expect([...deploymentRunnerKindSchema.options].sort()).toEqual(
            [...RUNTIME_RUNNER_KINDS].sort()
        )
        expect(
            runtimeRunnerOptionsSchema.options
                .map((option) => option.shape.runner.value)
                .sort()
        ).toEqual([...RUNTIME_RUNNER_KINDS].sort())
    })

    it('accepts every runner kind the registry dispatches, including swarm, static, kubernetes and nomad', () => {
        for (const kind of RUNTIME_RUNNER_KINDS) {
            const parsed = deploymentTriggerInputSchema.safeParse({
                serviceId: '00000000-0000-4000-8000-000000000001',
                execution: { runner: kind },
            })
            expect(parsed.success, `trigger contract rejects '${kind}'`).toBe(
                true
            )
        }
        expect(
            deploymentTriggerInputSchema.safeParse({
                serviceId: '00000000-0000-4000-8000-000000000001',
                execution: { runner: 'worker-runtime' },
            }).success
        ).toBe(false)
    })

    it('fails when an enum value has no runner, which is what CI must catch', async () => {
        for (const kind of RUNTIME_RUNNER_KINDS) {
            await expect(
                run(registry.execute(kind, executionInput)),
                `no runner executes '${kind}'`
            ).resolves.toBeDefined()
        }
    })
})

// ─── builder catalog vs the strategies the module registers ─────────────────

describe('builder catalog parity (DEPLOY-123)', () => {
    it('registers a strategy for every builder kind except the prebuilt-image one', () => {
        const moduleSource = readFileSync(
            path.join(DEPLOYMENT_ROOT, 'deployment.module.ts'),
            'utf8'
        )
        const registered = [
            ...(moduleSource.includes('new DockerfileBuilderStrategy(')
                ? ['dockerfile']
                : []),
            ...(moduleSource.includes('new DockerComposeBuilderStrategy(')
                ? ['docker_compose']
                : []),
            ...[
                ...moduleSource.matchAll(
                    /new BuildpackFamilyBuilderStrategy\(\s*'([a-z]+)'/g
                ),
            ].map((match) => match[1]!),
            ...(moduleSource.includes('new StaticSiteBuilderStrategy(')
                ? ['static']
                : []),
        ].sort()

        // `external` deploys an image built elsewhere: it has no build strategy, and
        // the artifact builder treats it as already published.
        const expected = deploymentBuilderKindSchema.options
            .filter((kind) => kind !== 'external')
            .sort()

        expect(registered).toEqual(expected)
    })
})

// ─── declared errors vs what this service can raise ─────────────────────────

/**
 * The contract's own modules are what DECLARE an error. The composed router does not
 * expose a usable per-procedure error map, and a procedure is not required to declare
 * every standard code (many declare only the domain errors they can produce) — so the
 * invariants pinned here are `every declaration starts from the shared standard set`
 * and `every code declared anywhere has a throw site`, not `all procedures carry all`.
 */
const CONTRACT_DIR = path.resolve(
    DEPLOYMENT_ROOT,
    '../../../../../../..',
    'packages/contracts/runtime/modules/deployment'
)

const contractModules = readdirSync(CONTRACT_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => ({
        file: entry.name,
        source: readFileSync(path.join(CONTRACT_DIR, entry.name), 'utf8'),
    }))

/** Extracts the balanced argument text of every `.errors(...)` call. */
function errorListArguments(source: string): string[] {
    const args: string[] = []
    const marker = '.errors('
    for (
        let at = source.indexOf(marker);
        at >= 0;
        at = source.indexOf(marker, at + marker.length)
    ) {
        let depth = 1
        let end = at + marker.length
        while (end < source.length && depth > 0) {
            if (source[end] === '(') depth++
            else if (source[end] === ')') depth--
            end++
        }
        args.push(source.slice(at + marker.length, end - 1))
    }
    return args
}

/**
 * True when `name` is a helper in the same file whose body spreads
 * `standardDomainErrorContracts(e...)` — named error lists are declared through
 * helpers (release-gate.ts), so their body is the declaration anchor.
 */
function helperStartsFromStandard(source: string, name: string): boolean {
    const at = source.indexOf(`const ${name} =`)
    if (at < 0) return false
    const paramsStart = source.indexOf('(', at)
    const arrowFrom = source.indexOf('=', at) + 1
    const lineEnd = source.indexOf('\n', at)
    let arrowAt: number
    if (paramsStart >= 0 && (lineEnd < 0 || paramsStart < lineEnd)) {
        let depth = 0
        let cursor = paramsStart
        for (; cursor < source.length; cursor++) {
            if (source[cursor] === '(') depth++
            else if (source[cursor] === ')' && --depth === 0) break
        }
        arrowAt = source.indexOf('=>', cursor + 1)
    } else {
        arrowAt = source.indexOf('=>', arrowFrom)
    }
    if (arrowAt < 0) return false
    const bodyStart = arrowAt + 2 + source.slice(arrowAt + 2).search(/\S/)
    if (bodyStart < arrowAt + 2) return false
    const open = source[bodyStart]
    let body: string
    if (open === '[' || open === '{') {
        const close = open === '[' ? ']' : '}'
        let depth = 0
        let end = bodyStart
        for (; end < source.length; end++) {
            if (source[end] === open) depth++
            else if (source[end] === close && --depth === 0) {
                end++
                break
            }
        }
        body = source.slice(bodyStart, end)
    } else {
        const lineEnd = source.indexOf('\n', bodyStart)
        body = source.slice(bodyStart, lineEnd < 0 ? undefined : lineEnd)
    }
    return /standardDomainErrorContracts\(e[,)]/.test(body)
}

function errorListStartsFromStandard(source: string, arg: string): boolean {
    if (/standardDomainErrorContracts\(e[,)]/.test(arg)) return true
    const helper = /^\s*([A-Za-z_$][\w$]*)\s*$/.exec(arg)
    return helper !== null && helperStartsFromStandard(source, helper[1]!)
}

const STANDARD_CODES = Object.values(STANDARD_DOMAIN_ORPC_CODE).sort()

/**
 * Codes in the shared standard set (declared on every procedure that uses the helper)
 * that this service never throws: the two transport-level failures belong to the
 * caller's dependency graph, and `TOO_MANY_REQUESTS` is the deploy-hook limiter's.
 */
const RAISED_ELSEWHERE = new Set([
    STANDARD_DOMAIN_ORPC_CODE.bad_gateway,
    STANDARD_DOMAIN_ORPC_CODE.dependency_missing,
    'TOO_MANY_REQUESTS',
])

const PRODUCER_MARKERS: Record<string, RegExp> = {
    [STANDARD_DOMAIN_ORPC_CODE.not_found]: /new RuntimeNotFound\(/,
    [STANDARD_DOMAIN_ORPC_CODE.validation]: /new RuntimeInvalid\(/,
    [STANDARD_DOMAIN_ORPC_CODE.conflict]: /new RuntimeConflict\(/,
    [STANDARD_DOMAIN_ORPC_CODE.forbidden]: /new RuntimeForbidden\(/,
    [STANDARD_DOMAIN_ORPC_CODE.unauthorized]: /ORPCError\('UNAUTHORIZED'/,
}

/** A contract procedure's segment: `export const <name> = ...` up to the next export. */
function contractSegment(source: string, name: string): string {
    const start = source.indexOf(`export const ${name} =`)
    if (start < 0) return ''
    const end = source.indexOf('\nexport ', start + 1)
    return source.slice(start, end < 0 ? undefined : end)
}

/**
 * The state-conflict procedures: each contract documents a 409 and the runtime
 * refuses a wrong state with `RuntimeConflict`. `throwSide` says which side of the
 * marker the throw sits on — the mutation guards put the throw first, while
 * redeploy's marker is the `if` predicate that opens the block holding the throw.
 */
const STATE_CONFLICT_SITES = [
    {
        procedure: 'delete',
        file: 'services/deployment/deployment.service.ts',
        marker: 'Cannot delete deployment with status',
        throwSide: 'before',
        contract: 'deploymentDeleteContract',
    },
    {
        procedure: 'cancel',
        file: 'services/deployment/deployment.service.ts',
        marker: 'Cannot cancel deployment with status',
        throwSide: 'before',
        contract: 'deploymentCancelContract',
    },
    {
        procedure: 'retry',
        file: 'services/deployment/deployment.service.ts',
        marker: 'Cannot retry deployment with status',
        throwSide: 'before',
        contract: 'deploymentRetryContract',
    },
    {
        procedure: 'rollback',
        file: 'services/deployment/deployment.service.ts',
        marker: 'Target deployment status is',
        throwSide: 'before',
        contract: 'deploymentRollbackContract',
    },
    {
        procedure: 'redeploy',
        file: 'services/deployment/deployment.service.ts',
        marker: "plan.blocked.code === 'status_running'",
        throwSide: 'after',
        contract: 'deploymentRedeployContract',
    },
] as const

/**
 * Pure reads: their refusals are output fields (`refusalCode`, `blocked`, `verdict`)
 * or a `RuntimeInvalid`/400, never a state conflict — so the contract must not
 * advertise a 409 the service cannot throw.
 */
const READ_ONLY_CONTRACT_MODULES = [
    { file: 'scale.ts', contracts: ['deploymentScalePreviewContract'] },
    {
        file: 'depth.ts',
        contracts: [
            'deploymentTimelineContract',
            'deploymentCompareContract',
            'deploymentRedeployPlanContract',
        ],
    },
    { file: 'window.ts', contracts: ['deploymentWindowContract'] },
    {
        file: 'image-auto-update.ts',
        contracts: ['deploymentCompareImageUpdateContract'],
    },
] as const

const OMITS_CONFLICT =
    /standardDomainErrorContracts\(e, \{ without: \['conflict'\] \}\)/

describe('contract error reachability (DEPLOY-123)', () => {
    it('found the deployment contract modules', () => {
        expect(contractModules.length).toBeGreaterThan(10)
        expect(contractModules.map((module) => module.file)).toContain(
            'crud.ts'
        )
    })

    it('starts every declared error list from the shared standard set', () => {
        // `trigger`, `delete`, `cancel`, `retry`, `rollback`, `scale` and `deployHook`
        // — every procedure this surface declares — build their list on
        // `standardDomainErrorContracts` (now with optional omissions such as
        // `{ without: ['conflict'] }`), so a declared code is one the mapper knows and
        // a bespoke code (deploy-hook's 429) can only be added NEXT TO the spread.
        const offenders = contractModules
            .map(({ file, source }) => {
                const lists = errorListArguments(source)
                const standard = lists.filter((arg) =>
                    errorListStartsFromStandard(source, arg)
                ).length
                return { file, lists: lists.length, standard }
            })
            .filter(({ lists, standard }) => lists !== standard)

        expect(
            offenders,
            'a declared error list does not start from the standard set'
        ).toEqual([])
    })

    it('raises every error code it declares, beyond the ones raised upstream', () => {
        const bespoke = [
            ...new Set(
                contractModules.flatMap(({ source }) =>
                    [...source.matchAll(/\be\('([A-Z_]+)'\)/g)].map(
                        (match) => match[1]!
                    )
                )
            ),
        ]
        const unraisable = [...STANDARD_CODES, ...bespoke]
            .filter(
                (code) =>
                    !(PRODUCER_MARKERS[code]?.test(runtimeSources) ?? false)
            )
            .filter((code) => !RAISED_ELSEWHERE.has(code))
            .sort()

        expect(
            unraisable,
            'a contract advertises an error this service never throws'
        ).toEqual([])
    })

    it('maps a state conflict to the 409 the delete/cancel/retry/rollback contracts document', () => {
        const conflict = new RuntimeConflict({ reason: 'x' })

        expect(conflict.kind).toBe('conflict')
        expect(STANDARD_DOMAIN_HTTP_STATUS.conflict).toBe(409)
        expect(STANDARD_DOMAIN_ORPC_CODE.conflict).toBe('CONFLICT')
    })

    it('has a conflict throw site on every procedure whose contract documents a 409', () => {
        // Checked in both directions for this set: every contract that documents a
        // STATE conflict (delete, cancel, retry, rollback, redeploy) is backed by a
        // `new RuntimeConflict(`, and every read-only procedure that cannot refuse
        // with a conflict does not declare a 409. A one-sided check would let either
        // an unthrowable 409 or a missing one pass.
        for (const {
            procedure,
            file,
            marker,
            throwSide,
            contract,
        } of STATE_CONFLICT_SITES) {
            const source = readFileSync(
                path.join(DEPLOYMENT_ROOT, file),
                'utf8'
            )
            const at = source.indexOf(marker)
            expect(
                at,
                `${procedure}: no guard '${marker}' in ${file}`
            ).toBeGreaterThan(-1)
            const window =
                throwSide === 'before'
                    ? source.slice(Math.max(0, at - 200), at)
                    : source.slice(at, at + 200)
            expect(
                window,
                `${procedure}: '${marker}' must be a RuntimeConflict (409), not a validation error`
            ).toContain('new RuntimeConflict(')

            const module = contractModules.find((entry) =>
                entry.source.includes(`export const ${contract} =`)
            )
            expect(
                module,
                `${procedure}: contract '${contract}' was not found`
            ).toBeDefined()
            expect(
                contractSegment(module!.source, contract),
                `${procedure}: '${contract}' must document the 409 it throws`
            ).toMatch(/standardDomainErrorContracts\(e\)/)
        }

        // The inverse: a pure read cannot throw a state conflict, so it must omit it.
        for (const { file, contracts } of READ_ONLY_CONTRACT_MODULES) {
            const module = contractModules.find((entry) => entry.file === file)
            expect(module, `no contract module '${file}'`).toBeDefined()
            for (const contract of contracts) {
                const segment = contractSegment(module!.source, contract)
                expect(
                    segment,
                    `${contract}: no contract segment in ${file}`
                ).not.toBe('')
                expect(
                    segment,
                    `${contract} is a pure read: omitting conflict keeps the typed 409 path honest`
                ).toMatch(OMITS_CONFLICT)
                expect(
                    segment,
                    `${contract} still declares a conflict code it cannot throw`
                ).not.toMatch(/e\('CONFLICT'\)|\.code\(['"]CONFLICT['"]\)/)
            }
        }
    })
})
