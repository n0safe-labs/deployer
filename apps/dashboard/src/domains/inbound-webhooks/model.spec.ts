import { describe, expect, it } from 'vitest'

import type {
    InboundWebhookEndpoint,
    InboundWebhookEvent,
} from '@deployer/bff-contracts/modules/webhooks/inbound-webhooks'

import { inboundWebhooksCopy as copy } from './copy'
import {
    authModeHint,
    authModeLabel,
    endpointStateModel,
    endpointToForm,
    endpointUrl,
    endpointUrlPath,
    emptyInboundWebhookForm,
    eventPatternIssues,
    eventPatternMatches,
    eventPatternSummary,
    eventRunbookColumn,
    eventStatusHint,
    eventStatusModel,
    formIssues,
    INBOUND_AUTH_MODES,
    INBOUND_EVENT_STATUSES,
    INBOUND_EVENT_STATUS_MODEL,
    isInboundAccessDenied,
    parseEventPatternsText,
    redactedPayloadText,
    rotateSecretIssues,
    rotationGraceActive,
    rotationGraceLabel,
    runbookBindingLabel,
    testResultSummary,
    toCreateInput,
    toRotateInput,
    toUpdateInput,
} from './model'

const ENDPOINT_ID = '11111111-1111-4111-8111-111111111111'
const RUNBOOK_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'

const endpoint: InboundWebhookEndpoint = {
    id: ENDPOINT_ID,
    organizationId: 'org-a',
    projectId: null,
    name: 'Deploy hooks',
    enabled: true,
    authMode: 'hmac_sha256',
    eventTypes: ['deployment.*', 'service.down'],
    maxPayloadBytes: 65_536,
    rateLimitPerMinute: 60,
    runbookId: RUNBOOK_ID,
    runbookTriggerConfig: { dedupeKey: 'deploy:*', reason: 'deploy failed' },
    secretConfigured: true,
    secretRotatedAt: null,
    previousSecretExpiresAt: null,
    rowVersion: 2,
    createdBy: 'admin-1',
    updatedBy: 'admin-1',
    createdAt: '2026-12-16T12:00:00.000Z',
    updatedAt: '2026-12-16T12:00:00.000Z',
}

const event: InboundWebhookEvent = {
    id: '44444444-4444-4444-8444-444444444444',
    endpointId: ENDPOINT_ID,
    organizationId: 'org-a',
    eventType: 'deployment.failed',
    idempotencyKey: 'evt-1',
    payload: { eventType: 'deployment.failed' },
    payloadBytes: 42,
    status: 'triggered',
    matchedRunbookId: RUNBOOK_ID,
    runbookRunId: 'run-1',
    error: null,
    sourceIp: '203.0.113.5',
    attempts: 1,
    receivedAt: '2026-12-16T12:00:00.000Z',
    processedAt: '2026-12-16T12:00:00.100Z',
}

describe('inbound webhook presentation model', () => {
    it('labels auth modes and gives every event status a tone and hint', () => {
        expect(INBOUND_AUTH_MODES).toEqual(['hmac_sha256', 'bearer'])
        expect(authModeLabel('hmac_sha256')).toBe(copy.authMode.hmac_sha256)
        expect(authModeLabel('bearer')).toBe(copy.authMode.bearer)
        expect(authModeHint('hmac_sha256')).toContain('x-deployer-signature')
        expect(authModeHint('bearer')).toContain('Bearer')

        expect(Object.keys(INBOUND_EVENT_STATUS_MODEL).sort()).toEqual(
            [...INBOUND_EVENT_STATUSES].sort()
        )
        for (const status of INBOUND_EVENT_STATUSES) {
            expect(eventStatusModel(status)).toEqual(
                INBOUND_EVENT_STATUS_MODEL[status]
            )
            expect(eventStatusHint(status)).not.toBe('')
        }
        expect(eventStatusModel('triggered').tone).toBe('live')
        expect(eventStatusModel('trigger_failed').tone).toBe('fault')
        expect(eventStatusModel('rate_limited').tone).toBe('fault')
        expect(eventStatusModel('unmatched').tone).not.toBe('live')
    })

    it('parses event patterns, rejects invalid ones and matches prefixes', () => {
        expect(
            parseEventPatternsText(
                'deployment.failed, deployment.*\n\n*\ndeployment.*'
            )
        ).toEqual(['deployment.failed', 'deployment.*', '*'])
        expect(eventPatternIssues('deployment.failed\ndeployment.*')).toEqual(
            []
        )
        expect(eventPatternIssues('')).toEqual([
            copy.sheet.validation.eventTypes,
        ])
        expect(eventPatternIssues('*bad')).toEqual([
            copy.sheet.validation.eventTypes,
        ])
        expect(eventPatternIssues('a*b')).toEqual([
            copy.sheet.validation.eventTypes,
        ])
        expect(eventPatternMatches('deployment.*', 'deployment.failed')).toBe(
            true
        )
        expect(eventPatternMatches('deployment.*', 'service.down')).toBe(false)
        expect(eventPatternMatches('*', 'anything')).toBe(true)
        expect(eventPatternSummary(['a', 'b', 'c'])).toBe('a · b +1')
        expect(eventPatternSummary([])).toBe(copy.common.none)
    })

    it('builds endpoint URLs and rotation grace labels deterministically', () => {
        expect(endpointUrlPath(ENDPOINT_ID)).toBe(
            `/inbound-webhooks/${ENDPOINT_ID}`
        )
        expect(endpointUrl(ENDPOINT_ID, 'https://api.example.test/')).toBe(
            `https://api.example.test/inbound-webhooks/${ENDPOINT_ID}`
        )
        expect(endpointUrl(ENDPOINT_ID)).toBe(
            `/inbound-webhooks/${ENDPOINT_ID}`
        )
        const now = Date.parse('2026-12-16T12:00:00.000Z')
        const active = {
            ...endpoint,
            previousSecretExpiresAt: new Date(now + 60_000).toISOString(),
        }
        expect(rotationGraceActive(active, now)).toBe(true)
        expect(rotationGraceLabel(active, now)).toContain('Previous secret')
        expect(
            rotationGraceActive(
                { ...endpoint, previousSecretExpiresAt: null },
                now
            )
        ).toBe(false)
        expect(rotationGraceLabel(endpoint, now)).toBe(
            copy.catalogue.rotationNever
        )
        expect(runbookBindingLabel(endpoint)).toBe(RUNBOOK_ID)
        expect(runbookBindingLabel({ ...endpoint, runbookId: null })).toBe(
            copy.catalogue.noRunbook
        )
        expect(endpointStateModel(endpoint)).toEqual({
            tone: 'live',
            word: copy.common.enabled,
        })
        expect(endpointStateModel({ enabled: false }).tone).toBe('idle')
        expect(isInboundAccessDenied({ status: 403 })).toBe(true)
        expect(isInboundAccessDenied({ code: 'UNAUTHORIZED' })).toBe(true)
        expect(isInboundAccessDenied({ status: 500 })).toBe(false)
    })

    it('serializes create/update forms with every endpoint field', () => {
        const form = endpointToForm(endpoint)
        expect(form).toMatchObject({
            name: 'Deploy hooks',
            enabled: true,
            authMode: 'hmac_sha256',
            eventTypesText: 'deployment.*\nservice.down',
            maxPayloadBytes: '65536',
            rateLimitPerMinute: '60',
            runbookId: RUNBOOK_ID,
            dedupeKey: 'deploy:*',
            reason: 'deploy failed',
            secret: '',
        })
        expect(formIssues(form, { editing: true })).toEqual([])

        const createForm = {
            ...emptyInboundWebhookForm(),
            name: ' Inbound ',
            projectId: PROJECT_ID,
            eventTypesText: 'deployment.failed, deployment.*',
            runbookId: RUNBOOK_ID,
            dedupeKey: ' deploy:* ',
            reason: ' deploy failed ',
            secret: 'secret-0123456789abcdef',
        }
        expect(formIssues(createForm, { editing: false })).toEqual([])
        expect(toCreateInput(createForm)).toEqual({
            name: 'Inbound',
            projectId: PROJECT_ID,
            enabled: true,
            authMode: 'hmac_sha256',
            eventTypes: ['deployment.failed', 'deployment.*'],
            maxPayloadBytes: 65_536,
            rateLimitPerMinute: 60,
            runbookId: RUNBOOK_ID,
            runbookTriggerConfig: {
                dedupeKey: 'deploy:*',
                reason: 'deploy failed',
            },
            secret: 'secret-0123456789abcdef',
        })
        expect(
            toUpdateInput({ ...form, projectId: '', runbookId: '' }, 7)
        ).toMatchObject({
            projectId: null,
            runbookId: null,
            expectedRowVersion: 7,
            eventTypes: ['deployment.*', 'service.down'],
        })
    })

    it('reports invalid form and rotation inputs', () => {
        const base = emptyInboundWebhookForm()
        expect(
            formIssues(
                {
                    ...base,
                    name: '',
                    projectId: 'bad',
                    eventTypesText: 'bad event',
                    maxPayloadBytes: '10',
                    rateLimitPerMinute: '0',
                    runbookId: 'nope',
                    dedupeKey: 'x'.repeat(201),
                    reason: 'x'.repeat(2001),
                    secret: 'short',
                },
                { editing: false }
            )
        ).toEqual(
            expect.arrayContaining([
                copy.sheet.validation.name,
                copy.sheet.validation.projectId,
                copy.sheet.validation.eventTypes,
                copy.sheet.validation.maxPayloadBytes,
                copy.sheet.validation.rateLimit,
                copy.sheet.validation.runbookId,
                copy.sheet.validation.dedupeKey,
                copy.sheet.validation.reason,
                copy.sheet.validation.secret,
            ])
        )
        expect(rotateSecretIssues('', '3600')).toEqual([])
        expect(rotateSecretIssues('short', '-1')).toEqual([
            copy.rotate.validation.secret,
            copy.rotate.validation.grace,
        ])
        expect(toRotateInput('', '60', 3)).toEqual({
            graceSeconds: 60,
            expectedRowVersion: 3,
        })
        expect(toRotateInput('secret-0123456789abcdef', '0')).toEqual({
            secret: 'secret-0123456789abcdef',
            graceSeconds: 0,
        })
    })

    it('formats events, payloads and test results for the screen', () => {
        expect(redactedPayloadText(event.payload)).toContain(
            'deployment.failed'
        )
        expect(eventRunbookColumn(event)).toBe('run-1')
        expect(eventRunbookColumn({ ...event, runbookRunId: null })).toBe(
            RUNBOOK_ID
        )
        expect(
            eventRunbookColumn({
                ...event,
                matchedRunbookId: null,
                runbookRunId: null,
            })
        ).toBe(copy.events.noRunbookRun)
        expect(
            testResultSummary({
                ok: true,
                endpointId: ENDPOINT_ID,
                runbook: {
                    id: RUNBOOK_ID,
                    name: 'Deploy recovery',
                    enabled: true,
                    triggerKind: 'webhook',
                },
                reason: null,
                checkedAt: '2026-12-16T12:00:00.000Z',
            })
        ).toContain('Deploy recovery')
        expect(
            testResultSummary({
                ok: true,
                endpointId: ENDPOINT_ID,
                runbook: null,
                reason: null,
                checkedAt: '2026-12-16T12:00:00.000Z',
            })
        ).toContain('no runbook')
    })
})
