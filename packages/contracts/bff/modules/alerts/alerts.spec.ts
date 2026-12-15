import { describe, expect, it } from 'vitest'

import { alertRuleDryRunContract, alertRuleHistoryContract } from './alerts'

type ValidateFn = (
    input: unknown
) =>
    | Promise<{ issues?: unknown; value?: unknown }>
    | { issues?: unknown; value?: unknown }

interface StandardSchemaLike {
    '~standard': { validate: ValidateFn }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

function contractInputSchema(contract: BuiltContract): StandardSchemaLike {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        StandardSchemaLike | undefined
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema
}

const draftRule = {
    name: 'Draft CPU',
    description: null,
    scope: 'service',
    projectId: null,
    serviceId: 'service-1',
    environmentId: null,
    condition: {
        kind: 'metric',
        eventType: null,
        metric: 'cpu.percent',
        comparator: 'gt',
        threshold: 90,
        durationSeconds: 0,
    },
    severity: 'critical',
    routing: { channelIds: [], allChannels: true },
    labels: {},
    cooldownSeconds: 900,
    enabled: true,
}

describe('the BFF alerts contract rule history input', () => {
    it('accepts { query: {} } without requiring a fake route id', async () => {
        const schema = contractInputSchema(alertRuleHistoryContract)
        const result = await schema['~standard'].validate({ query: {} })
        expect(result).not.toHaveProperty('issues')
        expect(result.value).toEqual({ query: { limit: 50 } })
    })

    it('does not carry a params.id field for the no-param history route', async () => {
        const schema = contractInputSchema(alertRuleHistoryContract)
        const result = await schema['~standard'].validate({
            params: { id: 'placeholder' },
            query: {},
        })
        expect(result).not.toHaveProperty('issues')
        expect(result.value).not.toHaveProperty('params')
        expect(result.value).toEqual({ query: { limit: 50 } })
    })
})

describe('the BFF alerts contract dry-run input', () => {
    it('accepts exactly one of ruleId or rule', async () => {
        const schema = contractInputSchema(alertRuleDryRunContract)
        expect(
            await schema['~standard'].validate({ ruleId: 'rule-1' })
        ).not.toHaveProperty('issues')
        expect(
            await schema['~standard'].validate({ rule: draftRule })
        ).not.toHaveProperty('issues')
    })

    it('rejects neither or both of ruleId and rule', async () => {
        const schema = contractInputSchema(alertRuleDryRunContract)
        expect(await schema['~standard'].validate({})).toHaveProperty('issues')
        expect(
            await schema['~standard'].validate({
                ruleId: 'rule-1',
                rule: draftRule,
            })
        ).toHaveProperty('issues')
    })
})
