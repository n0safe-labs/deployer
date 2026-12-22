import { describe, expect, it } from 'vitest'

import {
    groupSettingAllowViolationSchema,
    groupSettingEnforcedSchema,
    groupSettingsExplainContract,
    groupSettingsExplainSchema,
    groupSettingsViolationsContract,
} from './settings'

type ValidateFn = (input: unknown) => Promise<{
    issues?: unknown
    value?: unknown
}>

/** The schema the running handler validates with — not a local copy. */
function contractInputSchema(contract: unknown): ValidateFn {
    const descriptor = (
        contract as {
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
const validate = contractInputSchema(groupSettingsExplainContract)
const validateViolations = contractInputSchema(groupSettingsViolationsContract)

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
                    {
                        groupId,
                        name: 'Shop',
                        action: 'narrowed',
                        allow: { kind: 'range', min: 1, max: 10 },
                    },
                    {
                        groupId,
                        name: 'Shop',
                        action: 'skip-excluded',
                        value: 12,
                    },
                ],
                allow: { kind: 'range', min: 1, max: 10 },
                violations: [
                    {
                        code: 'not_allowed',
                        groupId,
                        groupName: 'Shop',
                        key: 'runtime.replicas',
                        envKind: null,
                        value: 12,
                        policyGroupId: groupId,
                        policyGroupName: 'Company',
                        message: 'Company does not allow 12.',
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

    it('parses typed allow violation and enforced refusals', () => {
        expect(
            groupSettingAllowViolationSchema.parse({
                code: 'not_allowed',
                groupId,
                groupName: 'Shop',
                key: 'runtime.replicas',
                envKind: null,
                value: 9,
                policyGroupId: groupId,
                policyGroupName: 'Company',
                message: 'Company does not allow 9.',
            })
        ).toMatchObject({ code: 'not_allowed', value: 9 })
        expect(
            groupSettingEnforcedSchema.parse({
                code: 'enforced',
                groupId,
                groupName: 'Shop',
                key: 'runtime.replicas',
                envKind: null,
                value: 2,
                enforcedByGroupId: groupId,
                enforcedByGroupName: 'Company',
                message: 'Company enforces 2.',
            })
        ).toMatchObject({ code: 'enforced' })
    })

    it('accepts the violations query with and without envKind', async () => {
        expect(
            (
                await validateViolations({
                    params: { groupId },
                    query: {},
                })
            ).issues
        ).toBeUndefined()
        expect(
            (
                await validateViolations({
                    params: { groupId },
                    query: { envKind: 'production' },
                })
            ).issues
        ).toBeUndefined()
    })
})
