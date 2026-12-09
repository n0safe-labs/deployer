import { describe, expect, it } from 'vitest'

import { planDomainRecords } from './domain-record-plan'

const hostname = 'app.example.com'
const zone = 'example.com'

describe('planDomainRecords', () => {
    it('plans a CNAME for a subdomain target', () => {
        const plan = planDomainRecords({
            hostname,
            zoneName: zone,
            providerType: 'route53',
            target: { kind: 'hostname', hostname: 'edge.example.net' },
        })
        expect(plan.refusedReason).toBeNull()
        expect(plan.records).toEqual([
            expect.objectContaining({
                name: hostname,
                type: 'CNAME',
                content: 'edge.example.net',
                reason: 'cname',
            }),
        ])
    })

    it('keeps an apex CNAME on Cloudflare because the provider flattens it', () => {
        const plan = planDomainRecords({
            hostname: zone,
            zoneName: zone,
            providerType: 'cloudflare',
            target: { kind: 'hostname', hostname: 'edge.example.net' },
        })
        expect(plan.records).toEqual([
            expect.objectContaining({
                type: 'CNAME',
                reason: 'provider-flattening',
            }),
        ])
    })

    it('uses ALIAS at the Route 53 apex when the target zone is known', () => {
        const plan = planDomainRecords({
            hostname: '@',
            zoneName: zone,
            providerType: 'route53',
            target: {
                kind: 'hostname',
                hostname: 'dualstack.lb.us-east-1.elb.amazonaws.com',
                aliasHostedZoneId: 'Z35SXDOTRQ7X7K',
            },
        })
        expect(plan.records).toEqual([
            expect.objectContaining({
                name: zone,
                type: 'ALIAS',
                content: 'dualstack.lb.us-east-1.elb.amazonaws.com',
                reason: 'alias',
            }),
        ])
    })

    it('flattens an apex hostname into A/AAAA when the caller resolved it', () => {
        const plan = planDomainRecords({
            hostname: zone,
            zoneName: zone,
            providerType: 'route53',
            target: {
                kind: 'hostname',
                hostname: 'edge.example.net',
                flattenedAddresses: ['203.0.113.10', '2001:db8::10'],
            },
        })
        expect(plan.flattened).toBe(true)
        expect(plan.records.map((record) => record.type)).toEqual(['A', 'AAAA'])
        expect(plan.records[0]).toEqual(
            expect.objectContaining({
                name: zone,
                content: '203.0.113.10',
                reason: 'cname-flattened',
            })
        )
    })

    it('refuses an apex CNAME on Route 53 with no ALIAS target or addresses', () => {
        const plan = planDomainRecords({
            hostname: zone,
            zoneName: zone,
            providerType: 'route53',
            target: { kind: 'hostname', hostname: 'edge.example.net' },
        })
        expect(plan.records).toEqual([])
        expect(plan.refusedReason).toMatch(/cannot put a CNAME at the apex/)
    })

    it('refuses an apex CNAME on a provider with no flattening story', () => {
        const plan = planDomainRecords({
            hostname: zone,
            zoneName: zone,
            providerType: 'other',
            target: { kind: 'hostname', hostname: 'edge.example.net' },
        })
        expect(plan.records).toEqual([])
        expect(plan.refusedReason).toMatch(/CNAME cannot live at the zone apex/)
    })

    it('plans A/AAAA for literal addresses and proxies only on Cloudflare', () => {
        const plan = planDomainRecords({
            hostname: 'www.example.com',
            zoneName: zone,
            providerType: 'cloudflare',
            proxied: true,
            target: {
                kind: 'addresses',
                addresses: ['203.0.113.5', '2001:db8::5'],
            },
        })
        expect(plan.records.map((record) => record.type)).toEqual(['A', 'AAAA'])
        expect(plan.records.every((record) => record.proxied)).toBe(true)
    })

    it('keeps an out-of-zone label inside the zone instead of writing outside it', () => {
        const plan = planDomainRecords({
            hostname: 'app.other.com',
            zoneName: zone,
            providerType: 'cloudflare',
            target: { kind: 'addresses', addresses: ['203.0.113.5'] },
        })
        expect(plan.refusedReason).toBeNull()
        expect(plan.records[0]?.name).toBe('app.other.com.example.com')
    })
})
