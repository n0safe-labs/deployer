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

describe('release settings', () => {
    it('accepts 1 to 10 approvers and refuses values outside the range', () => {
        expect(validateGroupSettingValues({ 'releases.approvers': 1 })).toEqual(
            []
        )
        expect(
            validateGroupSettingValues({ 'releases.approvers': 10 })
        ).toEqual([])
        expect(
            validateGroupSettingValues({ 'releases.approvers': 0 })
        ).not.toEqual([])
        expect(
            validateGroupSettingValues({ 'releases.approvers': 11 })
        ).not.toEqual([])
    })

    it('accepts a valid freeze-window JSON string', () => {
        const window = {
            id: 'holiday',
            name: 'Code freeze',
            days: [5],
            from: '18:00',
            to: '23:00',
            timezone: 'Europe/Berlin',
            action: 'block',
            enabled: true,
        }

        expect(
            validateGroupSettingValues({
                'releases.freezeWindows': JSON.stringify([window]),
            })
        ).toEqual([])
    })

    it('refuses a freeze window with an unknown time zone', () => {
        const window = {
            id: 'holiday',
            name: 'Code freeze',
            days: [5],
            from: '18:00',
            to: '23:00',
            timezone: 'Mars/Olympus',
            action: 'block',
            enabled: true,
        }

        expect(
            validateGroupSettingValues({
                'releases.freezeWindows': JSON.stringify([window]),
            }).join(' ')
        ).toContain("'releases.freezeWindows': freeze window 1:")
    })

    it('keeps releases.approvals a boolean toggle', () => {
        expect(
            validateGroupSettingValues({ 'releases.approvals': true })
        ).toEqual([])
        expect(
            validateGroupSettingValues({ 'releases.approvals': 'true' })
        ).not.toEqual([])
    })
})
