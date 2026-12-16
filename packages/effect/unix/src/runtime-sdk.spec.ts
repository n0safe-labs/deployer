import { oc } from '@orpc/contract'
import { implement } from '@orpc/server'
import { describe, expect, it } from 'vitest'

import {
    runtimeDiscoveryContract,
    runtimeMetaContract,
} from '@deployer/runtime-app-contracts'
import { RuntimeClient } from '@deployer/runtime-sdk'

import { UnixAuthError } from './auth/auth.errors'
import { TestUnixTransport } from './testing/test-socket'

import type { WorkloadPrincipal } from './auth/unix-auth.provider'
import type { TestUnixAuthProvider } from './testing/test-socket'

const CONTRACT = oc.router({
    meta: runtimeMetaContract,
    discovery: runtimeDiscoveryContract,
})

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'wl_e2e',
    serviceId: 'svc_e2e',
    deploymentId: 'dep_e2e',
    projectId: 'prj_e2e',
    environment: 'prod',
    node: 'node_e2e',
    scopes: ['identity', 'discovery'],
    expiresAt: Date.now() + 60_000,
}

const WHOAMI = {
    workloadId: PRINCIPAL.workloadId,
    serviceId: PRINCIPAL.serviceId,
    deploymentId: PRINCIPAL.deploymentId,
    projectId: PRINCIPAL.projectId,
    environment: PRINCIPAL.environment,
    node: PRINCIPAL.node,
    scopes: [...PRINCIPAL.scopes],
    protocolVersion: 1 as const,
}

const WORKER = {
    name: 'worker',
    endpoint: 'http://worker:3000',
    healthy: true,
    replicas: 2,
    deploymentId: null,
}

const auth: TestUnixAuthProvider = {
    verify({ token }) {
        if (token !== 'e2e-token') {
            return Promise.reject(
                new UnixAuthError({
                    status: 401,
                    code: 'UNAUTHENTICATED',
                    message: 'A valid workload token is required.',
                })
            )
        }
        return Promise.resolve(PRINCIPAL)
    },
}

const router = implement(CONTRACT).router({
    meta: {
        info: implement(runtimeMetaContract.info).handler(() => ({
            protocolVersion: 1 as const,
            minProtocolVersion: 1 as const,
            maxProtocolVersion: 1 as const,
            features: ['identity', 'discovery'] as const,
        })),
        whoami: implement(runtimeMetaContract.whoami).handler(() => WHOAMI),
        deployment: implement(runtimeMetaContract.deployment).handler(() => ({
            organizationId: '00000000-0000-4000-8000-000000000001',
            projectId: PRINCIPAL.projectId,
            environmentId: '00000000-0000-4000-8000-000000000002',
            environment: PRINCIPAL.environment,
            deploymentId: PRINCIPAL.deploymentId,
            serviceId: PRINCIPAL.serviceId,
            node: PRINCIPAL.node,
            release: null,
            image: null,
            replicas: 1,
            startedAt: null,
        })),
    },
    discovery: {
        resolve: implement(runtimeDiscoveryContract.resolve).handler(
            ({ input }) => ({ ...WORKER, name: input.params.name })
        ),
        list: implement(runtimeDiscoveryContract.list).handler(() => ({
            services: [WORKER],
        })),
        wait: implement(runtimeDiscoveryContract.wait).handler(({ input }) => ({
            ...WORKER,
            name: input.params.name,
        })),
    },
})

describe('Effect Unix transport + runtime contract + SDK', () => {
    it('serves the real contract to the real SDK over a real socket', async () => {
        const transport = await TestUnixTransport.start({
            router: router as never,
            auth,
        })
        const client = new RuntimeClient({
            socketPath: transport.socketPath,
            token: 'e2e-token',
        })

        try {
            await expect(client.whoami()).resolves.toEqual(WHOAMI)
            await expect(client.info()).resolves.toMatchObject({
                protocolVersion: 1,
                features: ['identity', 'discovery'],
            })
            await expect(
                client.discovery.resolve({ params: { name: 'worker' } })
            ).resolves.toEqual(WORKER)
            await expect(client.discovery.list({})).resolves.toEqual({
                services: [WORKER],
            })
        } finally {
            await client.close()
            await transport.stop()
        }
    })

    it('refuses a request with a token the provider rejects', async () => {
        const transport = await TestUnixTransport.start({
            router: router as never,
            auth,
        })
        const client = new RuntimeClient({
            socketPath: transport.socketPath,
            token: 'wrong-token',
        })

        try {
            await expect(client.info()).rejects.toMatchObject({
                kind: 'http',
                status: 401,
                code: 'UNAUTHENTICATED',
            })
        } finally {
            await client.close()
            await transport.stop()
        }
    })
})
