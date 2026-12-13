import { describe, expect, it } from 'vitest'

import {
    approvalItem,
    diffWorkloads,
    type WorkloadArtifacts,
} from './artifacts'

import type { CapabilityFacts } from '../ids'

const base = (
    overrides: Partial<WorkloadArtifacts> = {}
): WorkloadArtifacts => ({
    runner: 'swarm',
    image: 'ghcr.io/acme/api:1',
    command: null,
    replicas: 2,
    resources: { cpu: 1, memory: 512 },
    env: { NODE_ENV: 'production' },
    mounts: [],
    ports: [{ container: 3000 }],
    health: { enabled: true, path: '/healthz', intervalSeconds: 30 },
    placement: null,
    routes: [{ host: 'api.example.dev', middlewares: ['security'] }],
    ...overrides,
})

const severities = (items: ReturnType<typeof diffWorkloads>) =>
    items.map((item) => item.severity)

const FACTS: CapabilityFacts = {
    runner: 'swarm',
    builder: 'dockerfile',
    stack: null,
    primitive: 'api',
    environmentKind: 'production',
    swarm: true,
    tls: true,
    traefikVersion: '3.6',
    nodeCount: 2,
    providers: ['github'],
    requesterRole: 'operator',
    soleMember: false,
}

describe('diffWorkloads', () => {
    it('calls a replicas-only change a scale', () => {
        const items = diffWorkloads(base(), base({ replicas: 3 }))

        expect(severities(items)).toEqual(['scale'])
    })

    it('calls an image change a rollout, not a scale', () => {
        const items = diffWorkloads(
            base(),
            base({ image: 'ghcr.io/acme/api:2', replicas: 3 })
        )

        expect(severities(items)).toContain('rollout')
        expect(severities(items)).not.toContain('scale')
    })

    it('recreates on the docker runner', () => {
        const items = diffWorkloads(
            base({ runner: 'docker' }),
            base({ runner: 'docker', env: { NODE_ENV: 'staging' } })
        )

        expect(severities(items)).toContain('recreate')
    })

    it('marks a removed mount destructive and asks for confirmation', () => {
        const items = diffWorkloads(
            base({
                mounts: [{ type: 'volume', source: 'data', target: '/data' }],
            }),
            base()
        )
        const destructive = items.find(
            (item) => item.severity === 'destructive'
        )

        expect(destructive?.confirmation).toBe(true)
        expect(destructive?.artifact).toBe('container.mount')
    })

    it('reports a route change without replacing tasks', () => {
        const items = diffWorkloads(
            base(),
            base({
                routes: [
                    {
                        host: 'api.example.dev',
                        middlewares: ['security', 'ratelimit'],
                    },
                ],
            })
        )

        expect(severities(items)).toEqual(['route'])
    })

    it('says noop when nothing changes', () => {
        expect(severities(diffWorkloads(base(), base()))).toEqual(['noop'])
    })
})

describe('approvalItem', () => {
    it('requires approval for production when the requester cannot decide', () => {
        expect(approvalItem(FACTS)?.severity).toBe('approval')
        expect(
            approvalItem({ ...FACTS, environmentKind: 'staging' })
        ).toBeNull()
        expect(approvalItem({ ...FACTS, requesterRole: 'owner' })).toBeNull()
    })
})
