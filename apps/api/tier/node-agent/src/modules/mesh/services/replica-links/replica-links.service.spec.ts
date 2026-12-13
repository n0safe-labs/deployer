import { describe, expect, it, vi } from 'vitest'

import type { PooledConnection } from '@deployer/mesh-client'

import { replicaLinksOver } from './replica-links.service'

import type { ReplicaRecord } from '../../rules/replica-record'
import type { ClientContext, ClientLink } from '@orpc/client'

const replica = (overrides: Partial<ReplicaRecord> = {}): ReplicaRecord => ({
    service: 'runtime',
    replicaId: 'runtime-1',
    nodeId: 'node-a',
    address: 'ws://10.88.4.5:3105/mesh/ws',
    load: 0,
    keys: [],
    generation: 1,
    expiresAt: Date.now() + 60_000,
    ...overrides,
})

const connection = (answer = 'ok'): PooledConnection<ClientContext> => ({
    link: { call: () => Promise.resolve(answer) },
    close: () => Promise.resolve(),
    healthy: () => true,
})

const call = (link: ClientLink<ClientContext>) =>
    link.call(['logs', 'list'], {}, { context: {} })

describe('replicaLinksOver', () => {
    it('refuses a gossiped address outside the swarm prefix without ever connecting', async () => {
        const connect = vi.fn()
        const links = replicaLinksOver(connect)

        await expect(
            call(
                links.linkTo(
                    replica({
                        address: 'ws://169.254.169.254/latest/meta-data',
                    })
                )
            )
        ).rejects.toMatchObject({
            code: 'MESH_REPLICA_BLOCKED',
            replicaId: 'runtime-1',
            reason: 'address-outside-swarm-cidr',
        })
        expect(connect).not.toHaveBeenCalled()
    })

    it('remembers a failed link with its reason and stops dialling until the entry expires', async () => {
        let now = 1_000
        const connect = vi
            .fn()
            .mockRejectedValueOnce(new Error('connect refused'))
            .mockResolvedValue(connection())
        const links = replicaLinksOver(connect, {
            blockedMs: 5_000,
            now: () => now,
        })

        await expect(call(links.linkTo(replica()))).rejects.toMatchObject({
            _tag: 'LinkOpenFailed',
        })
        expect(connect).toHaveBeenCalledTimes(1)

        await expect(call(links.linkTo(replica()))).rejects.toMatchObject({
            reason: 'link-failed',
        })
        expect(connect).toHaveBeenCalledTimes(1)

        now = 6_000
        await expect(call(links.linkTo(replica()))).resolves.toBe('ok')
        expect(connect).toHaveBeenCalledTimes(2)
    })

    it('admits the prefix a deployment sets instead of the swarm default', async () => {
        const connect = vi.fn().mockResolvedValue(connection())
        const links = replicaLinksOver(connect, {
            swarmCidr: '127.0.0.0/8',
        })

        await expect(
            call(links.linkTo(replica({ address: 'ws://127.0.0.1:1/mesh/ws' })))
        ).resolves.toBe('ok')
        expect(connect).toHaveBeenCalledTimes(1)
    })
})
