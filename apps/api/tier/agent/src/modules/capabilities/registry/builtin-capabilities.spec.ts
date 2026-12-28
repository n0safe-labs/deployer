import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { AgentClientsShape } from '@/clients/service-clients'

import { builtinCapabilities } from './builtin-capabilities'

import type { CapabilityDefinition } from '../domain/capability'

const PROJECT_A = '11111111-1111-4111-8111-111111111111'
const DATABASE_ID = '66666666-6666-4666-8666-666666666666'

function capabilityOf(id: string): CapabilityDefinition {
    const capability = builtinCapabilities.find((item) => item.id === id)
    if (capability === undefined) throw new Error(`missing capability ${id}`)
    return capability
}

describe('builtin capability execution mappings', () => {
    it('lists project previews through the fleet previews client', async () => {
        const previews = [{ id: 'preview-1', subdomain: 'pr-1' }]
        const listProjectPreviews = vi.fn(() => Effect.succeed({ previews }))
        const clients = {
            fleet: {
                effect: {
                    previews: { listProjectPreviews },
                },
            },
        } as unknown as AgentClientsShape
        const capability = capabilityOf('previews.list')

        const result = await Effect.runPromise(
            capability.execute({ projectId: PROJECT_A }, { clients })
        )
        expect(listProjectPreviews).toHaveBeenCalledTimes(1)
        expect(listProjectPreviews).toHaveBeenCalledWith({
            params: { projectId: PROJECT_A },
        })
        expect(result).toEqual({ previews })
        expect(capability.input.safeParse({}).success).toBe(false)
        expect(
            capability.input.safeParse({ projectId: 'not-a-uuid' }).success
        ).toBe(false)
    })

    it('reads the group settings schema from the project client', async () => {
        const schema = { version: 1, specs: [] }
        const schemaCall = vi.fn(() => Effect.succeed(schema))
        const clients = {
            project: {
                effect: {
                    group: { schema: schemaCall },
                },
            },
        } as unknown as AgentClientsShape
        const capability = capabilityOf('groups.schema')

        const result = await Effect.runPromise(
            capability.execute({}, { clients })
        )
        expect(schemaCall).toHaveBeenCalledTimes(1)
        expect(schemaCall).toHaveBeenCalledWith({})
        expect(result).toBe(schema)
    })

    it('lists database backup executions without forwarding the projectId hint', async () => {
        const data = [{ id: 'execution-1', databaseId: DATABASE_ID }]
        const backupExecutionList = vi.fn(() => Effect.succeed({ data }))
        const clients = {
            database: {
                effect: { backupExecutionList },
            },
        } as unknown as AgentClientsShape
        const capability = capabilityOf('databases.backups')

        const result = await Effect.runPromise(
            capability.execute(
                {
                    databaseId: DATABASE_ID,
                    limit: 10,
                    projectId: PROJECT_A,
                },
                { clients }
            )
        )
        expect(backupExecutionList).toHaveBeenCalledWith({
            query: { databaseId: DATABASE_ID, limit: 10 },
        })
        expect(result).toEqual({ data })

        await Effect.runPromise(capability.execute({}, { clients }))
        expect(backupExecutionList).toHaveBeenLastCalledWith({
            query: { limit: 50 },
        })
    })
})
