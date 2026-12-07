import { describe, expect, it } from 'vitest'

import { validateGroupSettingValues } from './group-settings-validation'

describe('group setting values', () => {
    it('refuses a service setting with the wrong type', () => {
        expect(
            validateGroupSettingValues({ 'runtime.replicas': 'many' })
        ).not.toEqual([])
        expect(validateGroupSettingValues({ 'runtime.replicas': 3 })).toEqual(
            []
        )
    })

    it('applies the service cross-field rules to a group default', () => {
        // The timeout check compares against the interval in the same patch.
        expect(
            validateGroupSettingValues({
                'runtime.health.timeoutSeconds': 30,
                'runtime.health.intervalSeconds': 30,
            }).join(' ')
        ).toContain('The timeout must be shorter than the interval.')
    })

    it('applies the group schema formats', () => {
        expect(
            validateGroupSettingValues({ 'domains.domain': 'Not A Domain' })
        ).not.toEqual([])
        expect(
            validateGroupSettingValues({ 'domains.domain': 'example.com' })
        ).toEqual([])
    })

    it('applies per-key rules from the service registry', () => {
        expect(
            validateGroupSettingValues({ 'runtime.health.path': 'health' })
        ).not.toEqual([])
        expect(
            validateGroupSettingValues({
                'runtime.volumes': [
                    { kind: 'bind', source: 'relative', target: '/data' },
                ],
            })
        ).not.toEqual([])
        expect(
            validateGroupSettingValues({
                'runtime.placement.constraints': [
                    { key: 'zone', operator: 'eq', value: 'eu' },
                ],
            })
        ).not.toEqual([])
    })
})

describe('group setting conditions', () => {
    it('refuses a dependent value when its requirement is not in the patch', () => {
        expect(
            validateGroupSettingValues({ 'domains.dnsProvider': 'cloudflare' })
        ).toContain(
            'Set the domain first. The DNS provider writes records for it.'
        )
        expect(
            validateGroupSettingValues({
                'domains.domain': 'example.com',
                'domains.dnsProvider': 'cloudflare',
            })
        ).toEqual([])
    })
})
