import { describe, expect, it } from 'vitest'

import {
    PROVIDER_KINDS,
    accountNameProblem,
    addableKinds,
    capabilitiesOf,
    credentialFieldsOf,
    credentialInputProblem,
    kindOf,
    providerHref,
    usable,
} from './provider-model'

describe('provider model', () => {
    it('names the kind and falls back to the reported type', () => {
        expect(kindOf({ providerType: 'Cloudflare' }).label).toBe('Cloudflare')
        expect(kindOf({ providerType: 'GANDI' }).label).toBe('Gandi')
        expect(kindOf({ providerType: 'someone-else' }).label).toBe(
            'someone-else'
        )
    })
    it('reads capabilities from what the account can do', () => {
        expect(
            capabilitiesOf({
                zoneBrowsable: true,
                tunnelManagement: true,
                dnsManagement: true,
            })
        ).toEqual(['zones', 'domains', 'tunnels'])
        expect(
            capabilitiesOf({
                zoneBrowsable: false,
                tunnelManagement: false,
                dnsManagement: true,
            })
        ).toEqual(['zones', 'domains'])
        expect(
            capabilitiesOf({
                zoneBrowsable: false,
                tunnelManagement: false,
                dnsManagement: false,
            })
        ).toEqual([])
    })
    it('says an account is usable only with an accepted token and an active, connected state', () => {
        expect(
            usable({
                isActive: true,
                status: 'connected',
                tokenState: 'accepted',
            })
        ).toBe(true)
        expect(
            usable({
                isActive: true,
                status: 'degraded',
                tokenState: 'notChecked',
            })
        ).toBe(true)
        expect(
            usable({
                isActive: false,
                status: 'connected',
                tokenState: 'accepted',
            })
        ).toBe(false)
        expect(
            usable({
                isActive: true,
                status: 'connected',
                tokenState: 'rejected',
            })
        ).toBe(false)
        expect(
            usable({ isActive: true, status: 'error', tokenState: 'accepted' })
        ).toBe(false)
    })
    it('says what each kind gives and needs, and what can be added today', () => {
        const cloudflare = kindOf({ providerType: 'cloudflare' })
        expect(cloudflare.available).toBe(true)
        expect(cloudflare.gives.length).toBeGreaterThan(0)
        expect(cloudflare.tokenNeeds[0]).toBe('Zone: read')
        expect(kindOf({ providerType: 'gandi' }).available).toBe(false)
        expect(cloudflare.tokenNeedsBy.zones).toEqual([
            'Zone: read',
            'DNS: edit',
        ])
    })
    it('lists Cloudflare and Route 53 as addable, with two kinds marked as not available yet', () => {
        expect(addableKinds().map((entry) => entry.type)).toEqual([
            'cloudflare',
            'route53',
        ])
        expect(
            PROVIDER_KINDS.filter((entry) => !entry.available).map(
                (entry) => entry.label
            )
        ).toEqual(['Gandi', 'Google Cloud DNS'])
    })
    it('checks an account name: required, at most 64 characters, not already used', () => {
        expect(accountNameProblem('  ', [])).toBe(
            'Enter a name for the account'
        )
        expect(accountNameProblem('a'.repeat(64), [])).toBeNull()
        expect(accountNameProblem('a'.repeat(65), [])).toBe(
            'Use 64 characters or fewer'
        )
        expect(accountNameProblem(' Acme ', ['acme'])).toBe(
            'An account named “Acme” already exists. Choose another name'
        )
        expect(accountNameProblem('Acme 2', ['acme'])).toBeNull()
    })
    it('builds provider links in one place', () => {
        expect(providerHref('a b')).toBe('/network/providers/a%20b')
        expect(providerHref('cf', 'zones')).toBe('/network/providers/cf/zones')
        expect(providerHref('cf', 'zones', 'z/1')).toBe(
            '/network/providers/cf/zones/z%2F1'
        )
        expect(providerHref('cf', 'domains')).toBe(
            '/network/providers/cf/domains'
        )
    })
})

describe('provider credential capabilities', () => {
    it('knows which write-only credential fields each kind accepts', () => {
        expect(credentialFieldsOf('cloudflare')).toEqual(['apiToken'])
        expect(credentialFieldsOf('ROUTE53')).toEqual([
            'accessKeyId',
            'secretAccessKey',
            'sessionToken',
            'region',
            'endpoint',
            'hostedZoneId',
        ])
    })
    it('refuses missing credentials and an unsupported provider type', () => {
        expect(
            credentialInputProblem('cloudflare', { apiToken: 'cf-token' })
        ).toBeNull()
        expect(credentialInputProblem('cloudflare', { apiToken: ' ' })).toBe(
            'Enter the API token'
        )
        expect(
            credentialInputProblem('route53', {
                accessKeyId: 'AKIA',
                secretAccessKey: 'secret',
            })
        ).toBeNull()
        expect(credentialInputProblem('route53', { accessKeyId: 'AKIA' })).toBe(
            'Enter the secret access key'
        )
        expect(
            credentialInputProblem('route53', {
                accessKeyId: 'AKIA',
                secretAccessKey: 'secret',
                endpoint: 'not-a-url',
            })
        ).toBe('Enter the endpoint as a full URL')
        expect(credentialInputProblem('gandi', { apiToken: 'x' })).toContain(
            'no credential capability'
        )
    })
})
