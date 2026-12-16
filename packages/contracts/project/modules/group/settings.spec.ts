import { describe, expect, it } from 'vitest'

import {
    groupSettingsExplainContract,
    groupSettingsExplainSchema,
} from './settings'

type ValidateFn = (input: unknown) => Promise<{
    issues?: unknown
    value?: unknown
}>

/** The schema the running handler validates with — not a local copy. */
function contractInputSchema(): ValidateFn {
    const descriptor = (
        groupSettingsExplainContract as unknown as {
            '~orpc': {
                inputSchemas: readonly {
                    '~standard': { validate: ValidateFn }
                }[]
            }
        }
    )['~orpc']
    const schema = descriptor.inputSchemas[0]
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return (input) => schema['~standard'].validate(input)
}

const groupId = '00000000-0000-4000-8000-000000000001'
const validate = contractInputSchema()

describe('group settings explain contract', () => {
    it('keeps the response schema usable without a group id in steps', () => {
        expect(
            groupSettingsExplainSchema.parse({
                key: 'runtime.replicas',
                value: 2,
                sourceGroupId: groupId,
                steps: [
                    {
                        groupId,
                        name: 'Shop',
                        action: 'set',
                        value: 2,
                    },
                ],
            })
        ).toMatchObject({ key: 'runtime.replicas', value: 2 })
    })

    it('accepts key alone and key with envKind (back-compatible)', async () => {
        expect(
            (
                await validate({
                    params: { groupId },
                    query: { key: 'runtime.replicas' },
                })
            ).issues
        ).toBeUndefined()
        expect(
            (
                await validate({
                    params: { groupId },
                    query: {
                        key: 'runtime.replicas',
                        envKind: 'production',
                    },
                })
            ).issues
        ).toBeUndefined()
    })
})
