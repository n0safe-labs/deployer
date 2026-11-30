import { describe, expect, it } from 'vitest'

import { seedConfigForm, toConfigInput, UNSET } from './config-model'

import type { SettingNodeConfig } from '@deployer/bff-contracts'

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
    it('never carries the database URL and maps absent modes to "unset"', () => {
        const values = seedConfigForm(config)
        expect(values.databaseUrl).toBe('')
        expect(values.consistencyMode).toBe(UNSET)
        expect(values.meshUrls).toBe('https://a\nhttps://b')
    })
})

describe('toConfigInput', () => {
    it('keeps the stored database URL when the field is blank', () => {
        const input = toConfigInput(seedConfigForm(config))
        expect('databaseUrl' in input).toBe(false)
    })

    it('sends a typed database URL, clears blank text and unset modes to null', () => {
        const values = seedConfigForm(config)
        const input = toConfigInput({
            ...values,
            databaseUrl: ' postgresql://x/y ',
            region: ' ',
            roles: [],
        })
        expect(input.databaseUrl).toBe('postgresql://x/y')
        expect(input.region).toBeNull()
        expect(input.roles).toBeNull()
        expect(input.consistencyMode).toBeNull()
        expect(input.routingMode).toBe('balanced')
    })
})
