import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import type { WorkloadEgressEnforcement } from '@deployer/node-agent-contracts/node/egress'
import { resolveWorkloadEgress } from '@deployer/node-agent-contracts/node/egress-rules'
import { WorkloadEgressEnforcementRepository } from '@deployer/shared/core/modules/egress/workload-egress-enforcement.repository'

import { NodeAgentLink } from './node-agent-link'
import {
    WorkloadEgress,
    type WorkloadEgressRequest,
} from './workload-egress.service'

import type { ClientContext, ClientLink } from '@orpc/client'

const request: WorkloadEgressRequest = {
    mode: 'static',
    serviceName: 'web',
    deploymentId: 'deployment-1',
    serviceId: 'service-1',
    projectId: 'project-1',
    boundaryNetworkName: 'deployer-project-1',
    platformNetworkName: 'deployer-platform-overlay',
    boundarySubnet: '10.20.0.0/16',
    platformSubnet: '10.10.0.0/24',
    staticDestinations: ['203.0.113.0/24'],
}

const expectedChain = resolveWorkloadEgress({
    mode: request.mode,
    serviceName: request.serviceName,
    boundaryId: request.projectId,
    networkName: null,
    boundaryNetworkName: request.boundaryNetworkName,
    platformNetworkName: request.platformNetworkName,
    boundarySubnet: request.boundarySubnet,
    platformSubnet: request.platformSubnet,
    staticDestinations: request.staticDestinations,
}).chain

const status = (
    state: WorkloadEgressEnforcement['state'],
    detail = 'detail'
): WorkloadEgressEnforcement => ({
    chain: expectedChain,
    mode: 'static',
    state,
    scope: 'tasks',
    serviceName: 'web',
    nodeId: 'node-1',
    detail,
    selectors: ['10.20.0.5/32'],
    boundarySubnet: '10.20.0.0/16',
    platformSubnet: '10.10.0.0/24',
    checkedAt: 1_700_000_000_000,
})

const fakeDocker = {
    networks: {
        list: () => Effect.succeed([]),
    },
} as unknown as DockerEngine['Service']

const fakeRepository = () => {
    const record = vi.fn(() => Effect.void)
    return {
        record,
        listByChain: () => Effect.succeed([]),
    } as unknown as WorkloadEgressEnforcementRepository['Service'] & {
        record: ReturnType<typeof vi.fn>
    }
}

const runEnforce = (
    executor: InstanceType<typeof WorkloadEgress.live>,
    options: {
        link: ClientLink<ClientContext> | undefined
        repository: WorkloadEgressEnforcementRepository['Service']
    }
) =>
    Effect.runPromise(
        executor.enforce(request).pipe(
            Effect.provideService(DockerEngine, fakeDocker),
            Effect.provideService(NodeAgentLink, {
                current: () => options.link,
                nodeId: () => 'node-local',
            }),
            Effect.provideService(
                WorkloadEgressEnforcementRepository,
                options.repository
            )
        )
    )

describe('WorkloadEgress', () => {
    it('fails a deployment with no node agent link instead of allowing egress', async () => {
        const repository = fakeRepository()
        const executor = new WorkloadEgress.live({
            maxAttempts: 1,
            retryDelayMs: 0,
        })
        await expect(
            runEnforce(executor, { link: undefined, repository })
        ).rejects.toMatchObject({
            _tag: 'RuntimeInvalid',
            reason: expect.stringContaining('no node agent link'),
        })
        expect(repository.record).toHaveBeenCalledWith(
            expect.objectContaining({
                state: 'unavailable',
                appliedAt: null,
            })
        )
    })

    it('fails platform isolation too when the link is missing', async () => {
        const repository = fakeRepository()
        const executor = new WorkloadEgress.live({
            maxAttempts: 1,
            retryDelayMs: 0,
        })
        await expect(
            Effect.runPromise(
                executor
                    .enforce({
                        ...request,
                        mode: 'platform',
                        boundarySubnet: null,
                        staticDestinations: [],
                    })
                    .pipe(
                        Effect.provideService(DockerEngine, fakeDocker),
                        Effect.provideService(NodeAgentLink, {
                            current: () => undefined,
                            nodeId: () => undefined,
                        }),
                        Effect.provideService(
                            WorkloadEgressEnforcementRepository,
                            repository
                        )
                    )
            )
        ).rejects.toMatchObject({
            _tag: 'RuntimeInvalid',
            reason: expect.stringContaining('no node agent link'),
        })
    })

    it('retries status after a pending apply and records the enforced row', async () => {
        const repository = fakeRepository()
        const calls: string[] = []
        const link = {
            call: (path: readonly string[]) => {
                calls.push(path.join('.'))
                return Promise.resolve(
                    path.at(-1) === 'apply'
                        ? status('pending', 'waiting for tasks')
                        : { statuses: [status('enforced', 'verified')] }
                )
            },
        } as unknown as ClientLink<ClientContext>
        const executor = new WorkloadEgress.live({
            maxAttempts: 3,
            retryDelayMs: 0,
        })
        const result = await runEnforce(executor, { link, repository })

        expect(result.state).toBe('enforced')
        expect(calls[0]).toBe('node.egress.apply')
        expect(calls).toContain('node.egress.status')
        expect(repository.record).toHaveBeenCalledWith(
            expect.objectContaining({
                chain: expectedChain,
                mode: 'static',
                state: 'enforced',
                scope: 'tasks',
                nodeId: 'node-1',
                deploymentId: 'deployment-1',
                serviceId: 'service-1',
                projectId: 'project-1',
                appliedAt: new Date(1_700_000_000_000),
            })
        )
    })

    it('fails and records a refusal when the agent never confirms the chain', async () => {
        const repository = fakeRepository()
        const link = {
            call: () => Promise.resolve(status('failed', 'missing rules')),
        } as unknown as ClientLink<ClientContext>
        const executor = new WorkloadEgress.live({
            maxAttempts: 2,
            retryDelayMs: 0,
        })
        await expect(
            runEnforce(executor, { link, repository })
        ).rejects.toMatchObject({
            _tag: 'RuntimeInvalid',
            reason: expect.stringContaining('missing rules'),
        })
        expect(repository.record).toHaveBeenCalledWith(
            expect.objectContaining({
                state: 'failed',
                appliedAt: null,
            })
        )
    })
})
