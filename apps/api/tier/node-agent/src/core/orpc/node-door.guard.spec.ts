import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { MeshLocalOnly } from '../../modules/mesh/mesh.errors'
import { requireNodeDoor } from './node-door.guard'

describe('requireNodeDoor', () => {
    it('allows a local node-door context', async () => {
        await expect(
            Effect.runPromise(requireNodeDoor({ nodeDoor: true }))
        ).resolves.toBeUndefined()
    })

    it.each([
        ['empty context', {}],
        ['nodeDoor false', { nodeDoor: false }],
        ['peer context', { door: 'peer' }],
        ['missing context', null],
    ] as const)('refuses %s with MeshLocalOnly', async (_name, context) => {
        const failure = await Effect.runPromise(
            Effect.flip(requireNodeDoor(context))
        )
        expect(failure).toBeInstanceOf(MeshLocalOnly)
    })
})
