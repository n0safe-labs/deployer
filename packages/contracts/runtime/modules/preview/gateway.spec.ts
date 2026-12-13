import { describe, expect, it } from 'vitest'

import {
    previewGatewayStateContract,
    previewGatewayWakeContract,
} from './gateway'

const DEPLOYMENT_ID = '2b6f0f9e-6b6a-4b1e-9f3a-1d2c3b4a5e6f'

interface ParsedSchema {
    safeParse: (input: unknown) => { success: boolean }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

/** The schema the running handler validates with — not a local copy. */
function contractInputSchema(contract: BuiltContract): ParsedSchema {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        | ParsedSchema
        | undefined
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema
}

/**
 * The preview gateway is PUBLIC and the caller is remote. The wake route must
 * keep the COMPACT body (`input.deploymentId`), while the state route keeps the
 * detailed envelope because its input is the `query` part — declaring a
 * vestigial empty `params` object would move wake to a detailed envelope.
 */
describe('preview gateway input structure', () => {
    it('keeps the wake route on the compact body', () => {
        const input = contractInputSchema(previewGatewayWakeContract)

        expect(
            input.safeParse({
                deploymentId: DEPLOYMENT_ID,
                token: 'tok',
            }).success
        ).toBe(true)
        expect(
            input.safeParse({
                body: { deploymentId: DEPLOYMENT_ID, token: 'tok' },
            }).success
        ).toBe(false)
    })

    it('keeps the state route as a detailed query envelope', () => {
        const input = contractInputSchema(previewGatewayStateContract)

        expect(
            input.safeParse({ query: { host: 'preview.example.com' } }).success
        ).toBe(true)
        expect(
            input.safeParse({ host: 'preview.example.com' }).success
        ).toBe(false)
    })
})
