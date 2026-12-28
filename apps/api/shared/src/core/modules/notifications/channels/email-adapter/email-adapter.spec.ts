import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { startFakeSmtpServer } from '../__tests__/fake-smtp-server'

import { createEmailChannelAdapter } from './email-adapter'

import type { ChannelTarget, NotificationMessage } from '../../types'

const message: NotificationMessage = {
    eventId: '11111111-1111-4111-8111-111111111111',
    eventType: 'service.down',
    severity: 'critical',
    title: 'Service down — api',
    body: 'service.down (environment: production)',
    resourceKey: 'service:api',
    projectId: '22222222-2222-4222-8222-222222222222',
    occurredAt: '2026-11-16T10:00:00.000Z',
    link: '/dashboard/services?service=api',
}

const target = (overrides: Partial<ChannelTarget> = {}): ChannelTarget => ({
    kind: 'email',
    url: null,
    signingSecret: null,
    config: {},
    secrets: {},
    userIds: [],
    recipients: ['ops@example.com'],
    ...overrides,
})

const envFor = (port: number): Record<string, string> => ({
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(port),
    SMTP_SECURE: 'false',
    SMTP_STARTTLS: 'false',
    SMTP_FROM: 'Deployer <alerts@example.com>',
})

describe('email channel adapter', () => {
    it('sends the notification title, body and link to the configured recipients', async () => {
        const server = await startFakeSmtpServer()
        try {
            const adapter = createEmailChannelAdapter(envFor(server.port))
            const outcome = await Effect.runPromise(
                adapter.send(
                    target({
                        recipients: [
                            'ops@example.com',
                            ' OPS@example.com ',
                            '',
                            'admin@example.com',
                        ],
                    }),
                    message
                )
            )

            expect(outcome).toMatchObject({ delivered: true, statusCode: 250 })
            expect(server.messages).toHaveLength(1)
            expect(server.messages[0]?.recipients).toEqual([
                '<ops@example.com>',
                '<admin@example.com>',
            ])
            expect(server.messages[0]?.data).toContain('text/plain')
            expect(server.messages[0]?.data).toContain('text/html')
            // Quoted-printable keeps the body ASCII-safe.
            expect(server.messages[0]?.data).toContain('Service=20down')
            expect(server.messages[0]?.data).toContain(
                '/dashboard/services?service=3Dapi'
            )
        } finally {
            await server.close()
        }
    })

    it('reports not-configured instead of silently succeeding', async () => {
        const adapter = createEmailChannelAdapter({})
        const outcome = await Effect.runPromise(adapter.send(target(), message))
        expect(outcome).toMatchObject({ delivered: false })
        expect(outcome.error).toContain('smtp_not_configured')
        expect(outcome.error).toContain('SMTP_HOST')
    })

    it('reports a misconfiguration by name', async () => {
        const adapter = createEmailChannelAdapter({
            SMTP_HOST: 'smtp.example.com',
            SMTP_FROM: 'not-an-address',
        })
        const outcome = await Effect.runPromise(adapter.send(target(), message))
        expect(outcome).toMatchObject({ delivered: false })
        expect(outcome.error).toContain('smtp_misconfigured')
        expect(outcome.error).toContain('SMTP_FROM')
    })

    it('refuses an invalid recipient before opening a connection', async () => {
        const server = await startFakeSmtpServer()
        try {
            const adapter = createEmailChannelAdapter(envFor(server.port))
            const outcome = await Effect.runPromise(
                adapter.send(
                    target({ recipients: ['not-an-address'] }),
                    message
                )
            )
            expect(outcome).toMatchObject({ delivered: false })
            expect(outcome.error).toContain('invalid recipient')
            expect(server.commands).toHaveLength(0)
        } finally {
            await server.close()
        }
    })

    it('refuses a channel with no recipients', async () => {
        const adapter = createEmailChannelAdapter({})
        const outcome = await Effect.runPromise(
            adapter.send(target({ recipients: [] }), message)
        )
        expect(outcome).toMatchObject({
            delivered: false,
            error: 'email channel has no recipients',
        })
    })

    it('returns the SMTP failure as a delivery outcome', async () => {
        const server = await startFakeSmtpServer({
            auth: 'plain',
            rejectAuth: true,
        })
        try {
            const adapter = createEmailChannelAdapter({
                ...envFor(server.port),
                SMTP_USER: 'deployer',
                SMTP_PASS: 'super-secret-password',
            })
            const outcome = await Effect.runPromise(
                adapter.send(target(), message)
            )
            expect(outcome.delivered).toBe(false)
            expect(outcome.statusCode).toBe(535)
            expect(JSON.stringify(outcome)).not.toContain(
                'super-secret-password'
            )
        } finally {
            await server.close()
        }
    })

    it('bounds a stalled server by the test send budget', async () => {
        const server = await startFakeSmtpServer({ stallGreeting: true })
        try {
            const adapter = createEmailChannelAdapter(envFor(server.port))
            const started = Date.now()
            const outcome = await Effect.runPromise(
                adapter.send(target(), message, { budgetMs: 40 })
            )
            const elapsed = Date.now() - started

            expect(outcome.delivered).toBe(false)
            expect(outcome.error).toMatch(/budget|did not answer|timed out/)
            expect(elapsed).toBeLessThan(1_000)
        } finally {
            await server.close()
        }
    })
})
