/* eslint-disable turbo/no-undeclared-env-vars -- specs exercise runtime env inputs */
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { KubernetesClusterRegistry } from '../../../runners/kubernetes/registry/kubernetes-cluster-registry.service'
import { RunnerEnvPort } from '../../../runners/runners.ports'

import {
    KubernetesRuntimeDoorAdapter,
    type KubernetesAdapterFetch,
} from './kubernetes-runtime-door.adapter'
import {
    KUBERNETES_MANUAL_PATH,
    RuntimeDoorDependencyMissing,
    RuntimeDoorUpstreamFailed,
} from './runtime-door-provisioning.errors'

function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

const config = {
    apiUrl: 'https://k8s.example.test',
    token: 'k8s-token',
    caCert: 'CA PEM',
    namespace: 'team-a',
    routeBaseUrl: null,
}

function adapterWith(input: {
    fetchImpl?: KubernetesAdapterFetch
    env?: Record<string, string>
    resolve?: (clusterId?: string) => Effect.Effect<typeof config, unknown>
}) {
    const adapter = new KubernetesRuntimeDoorAdapter.live({
        ...(input.fetchImpl === undefined
            ? {}
            : { fetchImpl: input.fetchImpl }),
    })
    const registry = {
        resolve: input.resolve ?? (() => Effect.succeed(config)),
    }
    const env = {
        get: (key: string) => input.env?.[key],
    }
    const runWith = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    KubernetesClusterRegistry,
                    registry as never
                ),
                Effect.provideService(RunnerEnvPort, env as never)
            ) as Effect.Effect<A, E>
        )
    return { adapter, runWith }
}

describe('KubernetesRuntimeDoorAdapter config and dependency refusals', () => {
    it('resolves the cluster config through the registry and env host path', async () => {
        const resolve = vi.fn(() => Effect.succeed(config))
        const h = adapterWith({
            resolve,
            env: { KUBERNETES_RUNTIME_DOOR_HOST_PATH: '/var/lib/runtime' },
        })
        const resolved = await h.runWith(h.adapter.resolveConfig('cluster-a'))
        expect(resolved).toEqual(config)
        expect(resolve).toHaveBeenCalledWith('cluster-a')
        expect(await h.runWith(h.adapter.resolveRuntimeDoorHostPath())).toBe(
            '/var/lib/runtime'
        )
    })

    it.each([
        {
            reason: 'No Kubernetes cluster configuration is present: set KUBERNETES_API_URL + KUBERNETES_TOKEN',
            dependency: 'KUBERNETES_API_URL',
            error: () =>
                new RuntimeInvalid({
                    reason: 'No Kubernetes cluster configuration is present: set KUBERNETES_API_URL + KUBERNETES_TOKEN',
                }),
        },
        {
            reason: 'No Kubernetes credentials are present: set KUBERNETES_TOKEN',
            dependency: 'KUBERNETES_TOKEN',
            error: () =>
                new RuntimeInvalid({
                    reason: 'No Kubernetes credentials are present: set KUBERNETES_TOKEN',
                }),
        },
        {
            reason: "Kubernetes cluster 'cluster-a' does not exist",
            dependency: 'kubernetes-cluster-registry',
            error: () =>
                new RuntimeNotFound({
                    reason: "Kubernetes cluster 'cluster-a' does not exist",
                }),
        },
    ])(
        'maps registry failure to typed dependency $dependency with manual path',
        async ({ dependency, error }) => {
            const h = adapterWith({
                resolve: () => Effect.fail(error()),
            })
            const failure = await h
                .runWith(h.adapter.resolveConfig('cluster-a'))
                .then(
                    () => null,
                    (caught: unknown) => caught
                )
            expect(failure).toBeInstanceOf(RuntimeDoorDependencyMissing)
            expect(failure).toMatchObject({
                code: 'dependency_missing',
                dependency,
                manualPath: KUBERNETES_MANUAL_PATH,
            })
            expect((failure as RuntimeDoorDependencyMissing).reason).toMatch(
                /KUBERNETES_API_URL/
            )
            expect((failure as RuntimeDoorDependencyMissing).reason).toMatch(
                /KUBERNETES_TOKEN/
            )
            expect(KUBERNETES_MANUAL_PATH).toContain('KUBERNETES_CA_FILE')
            expect(KUBERNETES_MANUAL_PATH).toContain('kubectl apply')
        }
    )

    it('falls back to process.env when the env port filters the host path out', async () => {
        const previous = process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH
        process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH =
            '/var/lib/deployer/node-agent/runtime'
        try {
            const h = adapterWith({
                env: { KUBERNETES_RUNTIME_DOOR_HOST_PATH: '' },
            })
            expect(
                await h.runWith(h.adapter.resolveRuntimeDoorHostPath())
            ).toBe('/var/lib/deployer/node-agent/runtime')
        } finally {
            if (previous === undefined) {
                delete process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH
            } else {
                process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH = previous
            }
        }
    })

    it('prefers the injected env port over process.env', async () => {
        const previous = process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH
        process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH = '/from/process/env'
        try {
            const h = adapterWith({
                env: { KUBERNETES_RUNTIME_DOOR_HOST_PATH: '/from/env/port' },
            })
            expect(
                await h.runWith(h.adapter.resolveRuntimeDoorHostPath())
            ).toBe('/from/env/port')
        } finally {
            if (previous === undefined) {
                delete process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH
            } else {
                process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH = previous
            }
        }
    })

    it('refuses missing KUBERNETES_RUNTIME_DOOR_HOST_PATH with exact dependency and manual path', async () => {
        const previous = process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH
        delete process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH
        try {
            const h = adapterWith({})
            const failure = await h
                .runWith(h.adapter.resolveRuntimeDoorHostPath())
                .then(
                    () => null,
                    (caught: unknown) => caught
                )
            expect(failure).toBeInstanceOf(RuntimeDoorDependencyMissing)
            expect(failure).toMatchObject({
                dependency: 'kubernetes-runtime-door-host-path',
            })
            expect(
                (failure as RuntimeDoorDependencyMissing).manualPath
            ).toContain('KUBERNETES_RUNTIME_DOOR_HOST_PATH')
            expect(
                (failure as RuntimeDoorDependencyMissing).manualPath
            ).toContain('kubectl apply')
            expect((failure as RuntimeDoorDependencyMissing).reason).toContain(
                'KUBERNETES_RUNTIME_DOOR_HOST_PATH'
            )
        } finally {
            if (previous !== undefined) {
                process.env.KUBERNETES_RUNTIME_DOOR_HOST_PATH = previous
            }
        }
    })
})

describe('KubernetesRuntimeDoorAdapter HTTP operations', () => {
    it('server-side applies resources with bearer auth, CA and field manager', async () => {
        const calls: {
            url: string
            init: RequestInit & { tls?: unknown }
        }[] = []
        const fetchImpl: KubernetesAdapterFetch = vi.fn((url, init) => {
            calls.push({ url, init: init ?? {} })
            return Promise.resolve(
                json({
                    metadata: {
                        name: 'web',
                        uid: 'uid-1',
                        generation: 3,
                        resourceVersion: '42',
                    },
                })
            )
        })
        const h = adapterWith({ fetchImpl })
        const applied = await h.runWith(
            h.adapter.applyResource({
                config,
                namespace: 'team-a',
                kind: 'deployments',
                manifest: {
                    apiVersion: 'apps/v1',
                    kind: 'Deployment',
                    metadata: { name: 'web', namespace: 'team-a' },
                    spec: { replicas: 1 },
                },
            })
        )
        expect(applied).toEqual({
            uid: 'uid-1',
            name: 'web',
            generation: 3,
            resourceVersion: '42',
            body: {
                metadata: {
                    name: 'web',
                    uid: 'uid-1',
                    generation: 3,
                    resourceVersion: '42',
                },
            },
        })
        expect(calls[0]?.url).toBe(
            'https://k8s.example.test/apis/apps/v1/namespaces/team-a/deployments/web?fieldManager=deployer-runtime-door&force=true'
        )
        expect(calls[0]?.init.method).toBe('PATCH')
        expect(calls[0]?.init.headers).toMatchObject({
            Authorization: 'Bearer k8s-token',
            'Content-Type': 'application/apply-patch+yaml',
        })
        expect(calls[0]?.init.tls).toEqual({ ca: 'CA PEM' })
    })

    it('reads resources, treats 404 as null/delete idempotent and sends UID precondition', async () => {
        const calls: { url: string; method: string; body: unknown }[] = []
        let mode: 'ok' | '404' | '500' = 'ok'
        const fetchImpl: KubernetesAdapterFetch = vi.fn((url, init) => {
            const method = init?.method ?? 'GET'
            const body =
                typeof init?.body === 'string'
                    ? (JSON.parse(init.body) as unknown)
                    : null
            calls.push({ url, method, body })
            if (mode === '404') {
                return Promise.resolve(json({ message: 'not found' }, 404))
            }
            if (mode === '500') {
                return Promise.resolve(
                    json({ message: 'internal boom' }, 500)
                )
            }
            return Promise.resolve(
                json({
                    metadata: { name: 'web', uid: 'uid-1' },
                })
            )
        })
        const h = adapterWith({ fetchImpl })
        const read = await h.runWith(
            h.adapter.getResource({
                config,
                namespace: 'team-a',
                kind: 'networkpolicies',
                name: 'web',
            })
        )
        expect(read).toEqual({
            metadata: { name: 'web', uid: 'uid-1' },
        })
        expect(calls[0]).toMatchObject({
            url: 'https://k8s.example.test/apis/networking.k8s.io/v1/namespaces/team-a/networkpolicies/web',
            method: 'GET',
        })

        mode = '404'
        expect(
            await h.runWith(
                h.adapter.getResource({
                    config,
                    namespace: 'team-a',
                    kind: 'daemonsets',
                    name: 'missing',
                })
            )
        ).toBeNull()
        await expect(
            h.runWith(
                h.adapter.deleteResource({
                    config,
                    namespace: 'team-a',
                    kind: 'deployments',
                    name: 'web',
                    uid: 'uid-1',
                })
            )
        ).resolves.toBeUndefined()
        const deleteCall = calls[calls.length - 1]
        expect(deleteCall?.method).toBe('DELETE')
        expect(deleteCall?.url).toContain('propagationPolicy=Background')
        expect(deleteCall?.body).toEqual({
            propagationPolicy: 'Background',
            preconditions: { uid: 'uid-1' },
        })

        mode = '500'
        const failure = await h
            .runWith(
                h.adapter.applyResource({
                    config,
                    namespace: 'team-a',
                    kind: 'jobs',
                    manifest: { metadata: { name: 'job' } },
                })
            )
            .then(
                () => null,
                (caught: unknown) => caught
            )
        expect(failure).toBeInstanceOf(RuntimeDoorUpstreamFailed)
        expect(failure).toMatchObject({
            code: 'upstream_failed',
            provider: 'kubernetes',
            status: 500,
        })
        expect((failure as RuntimeDoorUpstreamFailed).reason).toMatch(
            /HTTP 500.*internal boom/
        )
    })
})
