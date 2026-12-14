import { describe, expect, it } from 'vitest'

import {
    diffEnvironments,
    type DiffEnvironmentConfig,
    type DiffInputs,
    type DiffVariableEntry,
} from './environment-diff.model'

/**
 * The pure diff: stable ordering, secret material never carried, counts
 * that match their items, and omitted groups for sections that were not
 * read — never a fabricated "equal".
 */

const LEFT_ID = '11111111-1111-4111-8111-111111111111'
const RIGHT_ID = '22222222-2222-4222-8222-222222222222'

function entry(overrides: Partial<DiffVariableEntry> = {}): DiffVariableEntry {
    return {
        key: 'KEY',
        serviceId: null,
        isSecret: false,
        value: 'value',
        ref: null,
        masked: null,
        hasValue: true,
        isDynamic: false,
        template: null,
        ...overrides,
    }
}

function rules(replicasMax = 1): Record<string, unknown> {
    return {
        profiles: [],
        autoDeployEnabled: true,
        deploymentStrategy: 'rolling',
        healthGate: 'strict',
        startupMode: 'parallel',
        replicas: { min: 1, max: replicasMax },
        trafficPolicy: {
            maxErrorRatePercent: 5,
            maxLatencyMs: 1000,
            allowCrossRegionFailover: false,
        },
    }
}

function envConfig(
    overrides: Partial<DiffEnvironmentConfig> = {}
): DiffEnvironmentConfig {
    return {
        rules: rules(),
        trigger: null,
        domainConfig: null,
        deploymentConfig: null,
        requireApproval: false,
        ...overrides,
    }
}

function inputs(overrides: Partial<DiffInputs> = {}): DiffInputs {
    return {
        left: {
            id: LEFT_ID,
            name: 'production',
            kind: 'stable',
            status: 'running',
            paused: false,
            description: 'prod',
        },
        right: {
            id: RIGHT_ID,
            name: 'staging',
            kind: 'stable',
            status: 'running',
            paused: true,
            description: 'prod',
        },
        leftConfig: envConfig(),
        rightConfig: envConfig(),
        leftVariables: [
            entry({ key: 'SAME', value: 'same' }),
            entry({ key: 'CHANGED', value: 'left-value' }),
            entry({ key: 'LEFT_ONLY', value: 'l' }),
            entry({
                key: 'API_KEY',
                isSecret: true,
                value: null,
                ref: 'env:aaa',
                masked: '••••••',
            }),
            entry({
                key: 'DB_PASS',
                isSecret: true,
                value: null,
                ref: 'secret:db-pass',
                masked: '••••••',
            }),
            entry({
                key: 'TOKEN',
                isSecret: true,
                value: null,
                ref: 'secret:left-token',
                masked: '••••••',
            }),
        ],
        rightVariables: [
            entry({ key: 'SAME', value: 'same' }),
            entry({ key: 'CHANGED', value: 'right-value' }),
            entry({ key: 'RIGHT_ONLY', value: 'r' }),
            entry({
                key: 'API_KEY',
                isSecret: true,
                value: null,
                ref: 'env:bbb',
                masked: '••••••',
            }),
            entry({
                key: 'DB_PASS',
                isSecret: true,
                value: null,
                ref: 'secret:db-pass',
                masked: '••••••',
            }),
            entry({
                key: 'TOKEN',
                isSecret: true,
                value: null,
                ref: 'secret:right-token',
                masked: '••••••',
            }),
        ],
        links: [
            {
                serviceId: 'svc-1',
                environmentId: LEFT_ID,
                serviceName: 'api',
                isEnabled: true,
                overrides: null,
            },
            {
                serviceId: 'svc-1',
                environmentId: RIGHT_ID,
                serviceName: 'api',
                isEnabled: false,
                overrides: { replicas: 2 },
            },
            {
                serviceId: 'svc-2',
                environmentId: LEFT_ID,
                serviceName: 'worker',
                isEnabled: true,
                overrides: null,
            },
        ],
        unavailable: [],
        generatedAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    }
}

function groupOf(diff: ReturnType<typeof diffEnvironments>, kind: string) {
    return diff.groups.find((group) => group.kind === kind)
}

describe('diffEnvironments', () => {
    it('groups differences by kind in fixed order with matching counts', () => {
        const diff = diffEnvironments(inputs())

        expect(diff.groups.map((group) => group.kind)).toEqual([
            'config',
            'variables',
            'secrets',
            'services',
            'links',
        ])
        for (const group of diff.groups) {
            expect(group.count).toBe(group.items.length)
        }

        expect(groupOf(diff, 'config')?.items).toEqual([
            { name: 'paused', left: 'active', right: 'paused', note: null },
        ])

        const variables = groupOf(diff, 'variables')?.items ?? []
        expect(variables.map((item) => item.name)).toEqual([
            'CHANGED',
            'LEFT_ONLY',
            'RIGHT_ONLY',
        ])
        expect(variables[0]).toMatchObject({
            left: 'left-value',
            right: 'right-value',
        })
    })

    it('never carries a secret value and never claims un-compared secrets equal', () => {
        const diff = diffEnvironments(inputs())
        const secrets = groupOf(diff, 'secrets')?.items ?? []

        // DB_PASS named refs match → no item. TOKEN named refs differ →
        // one item showing the refs only. API_KEY refs are per-row
        // `env:<id>` ids → reported as not compared, never as equal.
        expect(secrets.map((item) => item.name)).toEqual(['API_KEY', 'TOKEN'])
        expect(secrets[0]?.note).toContain('was not compared')
        expect(secrets[1]?.note).toBe('secret reference differs')
        expect(secrets[1]?.left).toContain('left-token')
        expect(secrets[1]?.right).toContain('right-token')

        const serialized = JSON.stringify(diff)
        expect(serialized).not.toContain('left-value-SECRET')
        // Secret entries carried no value, and the diff invented none.
        for (const item of secrets) {
            expect(item.left).not.toBe('••••••')
            expect(item.right).not.toBe('••••••')
        }
    })

    it('reports a full-config rules difference under config, count matching items', () => {
        const diff = diffEnvironments(
            inputs({
                rightConfig: envConfig({ rules: rules(3) }),
            })
        )

        const config = groupOf(diff, 'config')
        expect(config?.count).toBe(config?.items.length)
        expect(config?.items.map((item) => item.name)).toEqual([
            'paused',
            'rules',
        ])
        const rulesItem = config?.items.find((item) => item.name === 'rules')
        expect(rulesItem?.left).toContain('"max":1')
        expect(rulesItem?.right).toContain('"max":3')
        expect(rulesItem?.note).toBeNull()
    })

    it('produces no config item when the full config is identical', () => {
        const diff = diffEnvironments(
            inputs({
                right: {
                    id: RIGHT_ID,
                    name: 'staging',
                    kind: 'stable',
                    status: 'running',
                    paused: false,
                    description: 'prod',
                },
                leftConfig: envConfig({ requireApproval: true }),
                rightConfig: envConfig({ requireApproval: true }),
            })
        )

        const config = groupOf(diff, 'config')
        expect(config?.items).toEqual([])
        expect(config?.count).toBe(0)
    })

    it('omits a config field that was not read on one side', () => {
        const rightConfig = envConfig()
        delete rightConfig.rules

        const diff = diffEnvironments(
            inputs({
                leftConfig: envConfig({ rules: rules(9) }),
                rightConfig,
            })
        )

        const names =
            groupOf(diff, 'config')?.items.map((item) => item.name) ?? []
        expect(names).not.toContain('rules')
    })

    it('sorts items by name regardless of input order', () => {
        const reversed = inputs({
            leftVariables: [...(inputs().leftVariables ?? [])].reverse(),
            rightVariables: [...(inputs().rightVariables ?? [])].reverse(),
        })
        const diff = diffEnvironments(reversed)
        const names =
            groupOf(diff, 'variables')?.items.map((item) => item.name) ?? []
        expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    })

    it('diffs service set and link state separately', () => {
        const diff = diffEnvironments(inputs())

        expect(groupOf(diff, 'services')?.items).toEqual([
            {
                name: 'worker',
                left: 'linked',
                right: null,
                note: 'only in production',
            },
        ])

        const links = groupOf(diff, 'links')?.items ?? []
        expect(links).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    name: 'api',
                    note: 'enabled state differs',
                }),
                expect.objectContaining({
                    name: 'api',
                    note: 'overrides differ',
                }),
            ])
        )
    })

    it('omits groups whose reads failed and keeps them in unavailable', () => {
        const diff = diffEnvironments(
            inputs({
                leftVariables: null,
                unavailable: [
                    { section: 'variables', reason: 'project service timeout' },
                ],
            })
        )

        expect(diff.groups.map((group) => group.kind)).toEqual([
            'config',
            'services',
            'links',
        ])
        expect(diff.unavailable).toEqual([
            { section: 'variables', reason: 'project service timeout' },
        ])
        // Nothing in the remaining groups claims the variables matched.
        expect(JSON.stringify(diff.groups)).not.toContain('CHANGED')
    })

    it('omits service groups when the links read failed', () => {
        const diff = diffEnvironments(
            inputs({
                links: null,
                unavailable: [
                    { section: 'services', reason: 'links read failed' },
                    { section: 'links', reason: 'links read failed' },
                ],
            })
        )

        expect(diff.groups.map((group) => group.kind)).toEqual([
            'config',
            'variables',
            'secrets',
        ])
    })

    it('answers empty groups when both environments really match', () => {
        const diff = diffEnvironments(
            inputs({
                right: {
                    id: RIGHT_ID,
                    name: 'production',
                    kind: 'stable',
                    status: 'running',
                    paused: false,
                    description: 'prod',
                },
                leftVariables: [entry({ key: 'SAME', value: 'same' })],
                rightVariables: [entry({ key: 'SAME', value: 'same' })],
                links: [
                    {
                        serviceId: 'svc-1',
                        environmentId: LEFT_ID,
                        serviceName: 'api',
                        isEnabled: true,
                        overrides: null,
                    },
                    {
                        serviceId: 'svc-1',
                        environmentId: RIGHT_ID,
                        serviceName: 'api',
                        isEnabled: true,
                        overrides: null,
                    },
                ],
            })
        )

        for (const group of diff.groups) {
            expect(group.count).toBe(0)
        }
        expect(diff.unavailable).toEqual([])
    })
})
