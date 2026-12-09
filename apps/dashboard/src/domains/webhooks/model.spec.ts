import { describe, expect, it } from 'vitest'

import { WEBHOOK_EVENT_TYPES } from '@deployer/bff-contracts/modules/webhooks'

import {
    DELIVERY_STATUS,
    eventGroupLabel,
    eventLabel,
    eventSummary,
    headersToText,
    hostOfUrl,
    isAccessDenied,
    parseHeadersText,
    retrySummary,
    toWebhookBody,
    WEBHOOK_EVENT_CHOICES,
    WEBHOOK_EVENT_GROUPS,
    webhookFormIssues,
    type WebhookFormValues,
} from './model'

const values = (
    overrides: Partial<WebhookFormValues> = {}
): WebhookFormValues => ({
    name: 'Deploy hooks',
    url: 'https://hooks.example.com/deployer',
    eventTypes: ['deployment.failed'],
    enabled: true,
    active: true,
    headersText: '',
    clearHeaders: false,
    secret: '',
    timeoutMs: '10000',
    maxAttempts: '5',
    backoffBaseMs: '1000',
    backoffMaxMs: '60000',
    ...overrides,
})

describe('event catalogue', () => {
    it('offers every contract event exactly once', () => {
        expect(
            WEBHOOK_EVENT_CHOICES.map((event) => event.value).sort()
        ).toEqual([...WEBHOOK_EVENT_TYPES].sort())
        expect(
            new Set(WEBHOOK_EVENT_CHOICES.map((event) => event.value)).size
        ).toBe(WEBHOOK_EVENT_TYPES.length)
    })

    it('labels every group and event', () => {
        expect(eventLabel('deployment.failed')).toBe('Deployment failed')
        expect(eventLabel('webhook.test')).toBe('webhook.test')
        expect(eventGroupLabel('node.workloads.evacuated')).toBe('Fleet')
        expect(eventGroupLabel('backup.failed')).toBe('Backups')
        expect(WEBHOOK_EVENT_GROUPS.every((group) => group.hint !== '')).toBe(
            true
        )
    })

    it('summarises a selection without listing every event', () => {
        expect(eventSummary([])).toBe('No events selected')
        expect(
            eventSummary(['deployment.failed', 'deployment.succeeded'])
        ).toBe('Deployment failed · Deployment succeeded')
        expect(
            eventSummary([
                'deployment.failed',
                'deployment.succeeded',
                'node.down',
            ])
        ).toBe('Deployment failed · Deployment succeeded +1 more')
    })
})

describe('delivery presentation', () => {
    it('gives every terminal and in-flight status a distinct word', () => {
        expect(DELIVERY_STATUS.delivered).toEqual({
            tone: 'live',
            word: 'Delivered',
        })
        expect(DELIVERY_STATUS.retrying.tone).toBe('motion')
        expect(DELIVERY_STATUS['dead-letter'].tone).toBe('fault')
        expect(DELIVERY_STATUS.failed.word).toBe('Failed')
    })

    it('summarises the retry policy', () => {
        expect(
            retrySummary({
                maxAttempts: 5,
                backoffBaseMs: 1000,
                backoffMaxMs: 60_000,
            })
        ).toBe('5 attempts · 1 s → 1 min backoff')
        expect(
            retrySummary({
                maxAttempts: 1,
                backoffBaseMs: 500,
                backoffMaxMs: 1000,
            })
        ).toBe('1 attempt · 500 ms → 1 s backoff')
    })

    it('reduces a URL to its host', () => {
        expect(hostOfUrl('https://hooks.example.com/a?b=1')).toBe(
            'hooks.example.com'
        )
        expect(hostOfUrl('not a url')).toBe('not a url')
    })
})

describe('headers form text', () => {
    it('parses Name: value lines, ignoring blanks and comments', () => {
        expect(parseHeadersText('X-A: 1\n# comment\n\nX-B: two:three')).toEqual(
            { 'X-A': '1', 'X-B': 'two:three' }
        )
    })

    it('refuses a line without a colon and round-trips', () => {
        expect(() => parseHeadersText('bad line')).toThrow(
            'Expected "Name: value"'
        )
        const headers = { 'X-A': '1', 'X-B': 'two' }
        expect(parseHeadersText(headersToText(headers))).toEqual(headers)
    })
})

describe('webhook form', () => {
    it('accepts a valid form', () => {
        expect(webhookFormIssues(values())).toEqual({})
    })

    it('reports the required fields and a non-http URL', () => {
        expect(webhookFormIssues(values({ name: ' ', url: '' }))).toMatchObject(
            {
                name: expect.any(String),
                url: expect.any(String),
            }
        )
        expect(
            webhookFormIssues(values({ url: 'ftp://hooks.example.com' }))
        ).toMatchObject({ url: expect.any(String) })
        expect(
            webhookFormIssues(
                values({ url: 'https://user:pass@hooks.example.com' })
            )
        ).toMatchObject({ url: expect.any(String) })
    })

    it('requires an event and valid numeric bounds', () => {
        const errors = webhookFormIssues(
            values({
                eventTypes: [],
                timeoutMs: '10',
                maxAttempts: '0',
                backoffBaseMs: '100',
                backoffMaxMs: '50',
            })
        )
        expect(errors.eventTypes).toBeDefined()
        expect(errors.timeoutMs).toBeDefined()
        expect(errors.maxAttempts).toBeDefined()
        expect(errors.backoffBaseMs).toBeDefined()
        expect(errors.backoffMaxMs).toBeDefined()
    })

    it('refuses a maximum backoff below the base and a malformed header line', () => {
        expect(
            webhookFormIssues(
                values({ backoffBaseMs: '5000', backoffMaxMs: '1000' })
            )
        ).toMatchObject({ backoffMaxMs: expect.any(String) })
        expect(
            webhookFormIssues(values({ headersText: 'bad line' }))
        ).toMatchObject({ headersText: expect.any(String) })
    })

    it('omits a blank secret so create generates one and update keeps the old one', () => {
        const create = toWebhookBody(values(), false)
        expect(create).not.toHaveProperty('secret')
        const update = toWebhookBody(values(), true)
        expect(update).not.toHaveProperty('secret')
    })

    it('includes a supplied secret exactly once and converts numeric fields', () => {
        const body = toWebhookBody(
            values({
                secret: 'a-signing-secret-value-1234',
                headersText: 'X-Tenant: a',
                timeoutMs: '12000',
                maxAttempts: '3',
                backoffBaseMs: '500',
                backoffMaxMs: '20000',
            }),
            false
        )
        expect(body).toMatchObject({
            name: 'Deploy hooks',
            url: 'https://hooks.example.com/deployer',
            eventTypes: ['deployment.failed'],
            enabled: true,
            active: true,
            secret: 'a-signing-secret-value-1234',
            headers: { 'X-Tenant': 'a' },
            timeoutMs: 12_000,
            retry: {
                maxAttempts: 3,
                backoffBaseMs: 500,
                backoffMaxMs: 20_000,
            },
        })
    })

    it('distinguishes a role refusal from an outage', () => {
        expect(isAccessDenied({ code: 'UNAUTHORIZED' })).toBe(true)
        expect(isAccessDenied({ status: 403 })).toBe(true)
        expect(isAccessDenied({ status: 502 })).toBe(false)
    })

    it('can clear stored headers while editing', () => {
        const body = toWebhookBody(
            values({ clearHeaders: true, headersText: '' }),
            true
        )
        expect(body).toMatchObject({ headers: null })
        const adding = toWebhookBody(values({ clearHeaders: true }), false)
        expect(adding).not.toHaveProperty('headers')
    })
})
