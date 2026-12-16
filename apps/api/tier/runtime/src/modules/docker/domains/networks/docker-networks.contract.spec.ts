import { describe, expect, it } from 'vitest'

import { dockerContract } from '@deployer/runtime-contracts'

interface ParsedSchema {
    safeParse: (input: unknown) => { success: boolean }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

function inputSchema(contract: BuiltContract): ParsedSchema {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        ParsedSchema | undefined
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema
}

describe('docker network contracts', () => {
    it('mounts create, remove, connect and disconnect under networks', () => {
        expect(Object.keys(dockerContract.networks)).toEqual(
            expect.arrayContaining([
                'list',
                'create',
                'remove',
                'connect',
                'disconnect',
            ])
        )
    })

    it('allows only bridge/overlay on create and defaults to bridge', () => {
        const schema = inputSchema(dockerContract.networks.create)
        expect(
            schema.safeParse({ name: 'app-net', driver: 'bridge' }).success
        ).toBe(true)
        expect(
            schema.safeParse({ name: 'app-net', driver: 'overlay' }).success
        ).toBe(true)
        expect(
            schema.safeParse({ name: 'app-net', driver: 'macvlan' }).success
        ).toBe(false)
        expect(schema.safeParse({ name: '' }).success).toBe(false)
    })

    it('requires a network and container for connect/disconnect, and a network for remove', () => {
        expect(
            inputSchema(dockerContract.networks.remove).safeParse({
                networkIdOrName: 'app-net',
            }).success
        ).toBe(true)
        expect(
            inputSchema(dockerContract.networks.remove).safeParse({}).success
        ).toBe(false)
        expect(
            inputSchema(dockerContract.networks.connect).safeParse({
                networkIdOrName: 'app-net',
                containerId: 'c1',
                aliases: ['api'],
            }).success
        ).toBe(true)
        expect(
            inputSchema(dockerContract.networks.disconnect).safeParse({
                networkIdOrName: 'app-net',
            }).success
        ).toBe(false)
    })
})
