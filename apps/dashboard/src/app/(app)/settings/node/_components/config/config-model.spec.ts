import { describe, expect, it } from 'vitest'

import type { SettingNodeConfig } from '@deployer/bff-contracts'

import { seedConfigForm, toConfigInput } from './config-model'

const config: SettingNodeConfig = {
    nodeId: 'n1',
    strategy: 'remote',
    meshUrls: ['https://a', 'https://b'],
    databaseUrlMasked: 'postgresql://app:••••@db/x',
    configuredAt: null,
    updatedAt: '2026-01-01T00:00:00.000Z',
    region: 'eu',
    zone: null,
    version: null,
    roles: ['edge'],
    routingMode: 'balanced',
    consistencyMode: null,
    lifecycleState: null,
}

describe('seedConfigForm', () => {
    it('never carries the database URL and joins the mesh addresses', () => {
        const values = seedConfigForm(config)
        expect(values.databaseUrl).toBe('')
        expect(values.meshUrls).toBe('https://a\nhttps://b')
    })

    it('does not make the node-reported fields form values', () => {
        const values = seedConfigForm(config)
        expect('region' in values).toBe(false)
        expect('zone' in values).toBe(false)
        expect('version' in values).toBe(false)
        expect('roles' in values).toBe(false)
        expect('routingMode' in values).toBe(false)
        expect('consistencyMode' in values).toBe(false)
    })
})

describe('toConfigInput', () => {
    it('keeps the stored database URL when the field is blank', () => {
        const input = toConfigInput(seedConfigForm(config))
        expect('databaseUrl' in input).toBe(false)
    })

    it('sends a typed database URL and never a node-reported field', () => {
        const values = seedConfigForm(config)
        const input = toConfigInput({
            ...values,
            databaseUrl: ' postgresql://x/y ',
        })
        expect(input.databaseUrl).toBe('postgresql://x/y')
        expect('region' in input).toBe(false)
        expect('roles' in input).toBe(false)
        expect('consistencyMode' in input).toBe(false)
        expect('routingMode' in input).toBe(false)
    })
})
