import { describe, expect, it } from 'vitest'

import { canonicalQuery, signAwsRequest } from './route53-sigv4'

describe('signAwsRequest', () => {
    it('signs a Route 53 request deterministically for a fixed clock', () => {
        const headers = signAwsRequest({
            method: 'POST',
            url: new URL(
                'https://route53.amazonaws.com/2013-04-01/hostedzone/Z123/rrset/'
            ),
            body: '<ChangeResourceRecordSetsRequest/>',
            credentials: {
                accessKeyId: 'AKIDEXAMPLE',
                secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
            },
            now: new Date('2026-12-09T10:00:00.000Z'),
        })
        expect(headers['X-Amz-Date']).toBe('20261209T100000Z')
        expect(headers['X-Amz-Content-Sha256']).toMatch(/^[0-9a-f]{64}$/)
        expect(headers.Authorization).toMatch(
            /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261209\/us-east-1\/route53\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/
        )
    })

    it('includes the session token in the signed headers when present', () => {
        const headers = signAwsRequest({
            method: 'GET',
            url: new URL('https://route53.amazonaws.com/2013-04-01/hostedzone'),
            body: '',
            credentials: {
                accessKeyId: 'AKIDEXAMPLE',
                secretAccessKey: 'secret',
                sessionToken: 'token',
            },
            now: new Date('2026-12-09T10:00:00.000Z'),
        })
        expect(headers['X-Amz-Security-Token']).toBe('token')
        expect(headers.Authorization).toContain('x-amz-security-token')
    })

    it('sorts query parameters canonically', () => {
        const url = new URL(
            'https://route53.amazonaws.com/2013-04-01/hostedzone?maxitems=100&marker=Z'
        )
        expect(canonicalQuery(url)).toBe('marker=Z&maxitems=100')
    })
})
