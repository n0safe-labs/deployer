import { describe, expect, it } from 'vitest'

import {
    alertHref,
    alertLabel,
    countLabel,
    isAlertSource,
    sourceLabel,
} from './model'

describe('the metrics presentation', () => {
    it('links every alert code to the page that can act on it', () => {
        expect(alertLabel('node-down')).toBe('Node down')
        expect(alertHref('node-down')).toBe('/fleet/nodes')
        expect(alertHref('backup-overdue')).toBe('/backups')
        expect(alertHref('certificate-expiring')).toBe('/network/certificates')
        expect(alertHref('api-token-expiring')).toBe('/access/keys')
        expect(alertHref('scanner-gate-blocked')).toBe('/releases')
    })

    it('names a source in the sentence the page shows', () => {
        expect(sourceLabel('deployments')).toBe('release counts')
        expect(sourceLabel('deploymentAlerts')).toBe(
            'the recent releases used for alerts'
        )
        expect(sourceLabel('inventory')).toBe('groups, projects and services')
        expect(sourceLabel('apiTokens')).toBe('your API keys')
    })

    it('does not treat missing release counts as missing alert sources', () => {
        expect(isAlertSource('deploymentAlerts')).toBe(true)
        expect(isAlertSource('engine')).toBe(true)
        expect(isAlertSource('deployments')).toBe(false)
        expect(isAlertSource('inventory')).toBe(false)
    })

    it('never prints an unchecked count as zero', () => {
        expect(countLabel(0, false)).toBe('Not checked')
        expect(countLabel(null, true)).toBe('Not checked')
        expect(countLabel(0, true)).toBe('0')
        expect(countLabel(3, true)).toBe('3')
    })
})
