import { describe, expect, it } from 'vitest'

import { bffContract, ingressEnvKindSchema } from '@deployer/bff-contracts'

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

describe('ingress envKind contract validation', () => {
    it('allows only the DB enum values', () => {
        for (const value of [
            'production',
            'staging',
            'development',
            'custom',
        ]) {
            expect(ingressEnvKindSchema.safeParse(value).success).toBe(true)
        }
        expect(ingressEnvKindSchema.safeParse('qa').success).toBe(false)
    })

    it('rejects an invalid envKind on preview before the BFF service is reached', () => {
        const schema = inputSchema(bffContract.ingress.preview)
        expect(
            schema.safeParse({
                envKind: 'production',
                definitionIds: [],
            }).success
        ).toBe(true)
        expect(
            schema.safeParse({
                envKind: 'qa',
                definitionIds: [],
            }).success
        ).toBe(false)
    })
})
