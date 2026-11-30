import { describe, expect, it } from 'vitest'

import { redactDetail } from '../redact'
import { auditSentence, shortId } from '../sentence'

const UUID = '7f1c2f8e-9a4b-4c3d-8e2f-1a2b3c4d5e6f'

describe('auditSentence', () => {
    it('names the actor, the verb and the target', () => {
        expect(
            auditSentence({
                action: 'role-change',
                targetId: UUID,
                actor: 'Test Operator',
            })
        ).toBe(`Test Operator changed the role of ${shortId(UUID)}`)
    })

    it('drops the target when the event has none', () => {
        expect(
            auditSentence({
                action: 'sign-in',
                targetId: null,
                actor: 'Test Operator',
            })
        ).toBe('Test Operator signed in')
    })

    it('falls back to the raw action instead of guessing a verb', () => {
        expect(
            auditSentence({
                action: 'some-new-event',
                targetId: null,
                actor: 'scheduler',
            })
        ).toBe('scheduler did some-new-event on')
    })
})

describe('redactDetail', () => {
    it('redacts a secret by key and keeps ordinary fields', () => {
        expect(
            redactDetail({
                role: 'admin',
                webhookSecret: 'super-secret',
                apiKey: 'abc',
            })
        ).toEqual([
            { key: 'role', value: 'admin', redacted: false },
            { key: 'webhookSecret', value: null, redacted: true },
            { key: 'apiKey', value: null, redacted: true },
        ])
    })

    it('summarises a nested object instead of dumping it', () => {
        expect(redactDetail({ scope: { projectId: 'p-1' } })).toEqual([
            { key: 'scope', value: '{…}', redacted: false },
        ])
    })

    it('truncates a long value', () => {
        const entries = redactDetail({ note: 'x'.repeat(500) })
        expect(entries).toHaveLength(1)
        expect(entries[0]?.redacted).toBe(false)
        expect(entries[0]?.value).toHaveLength(201)
    })
})
