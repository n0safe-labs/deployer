import { describe, expect, it } from 'vitest'

import { startFakeSmtpServer } from '../__tests__/fake-smtp-server'

import {
    buildMimeMessage,
    dotStuff,
    encodeQuotedPrintable,
    isValidEmailAddress,
    parseSmtpMailbox,
    renderNotificationEmail,
    resolveSmtpConfig,
    sendSmtpMail,
    SmtpMessageInvalid,
    type SmtpConfig,
} from './smtp'

const configured = (
    port: number,
    overrides: Record<string, unknown> = {},
    timeoutMs = 2_000
): SmtpConfig => {
    const result = resolveSmtpConfig(
        {
            SMTP_HOST: '127.0.0.1',
            SMTP_PORT: String(port),
            SMTP_STARTTLS: 'false',
            SMTP_FROM: 'Deployer Alerts <alerts@example.com>',
            ...overrides,
        },
        { timeoutMs }
    )
    if (result.status !== 'configured')
        throw new Error(
            `expected configured SMTP, got ${result.status}: ${result.reason}`
        )
    return result.config
}

describe('resolveSmtpConfig', () => {
    it('reports not configured when no host is set', () => {
        const result = resolveSmtpConfig({})
        expect(result).toMatchObject({
            status: 'not_configured',
            reason: 'SMTP_HOST is not set',
        })
    })

    it('requires a from address once a host is set', () => {
        const result = resolveSmtpConfig({ SMTP_HOST: 'smtp.example.com' })
        expect(result).toMatchObject({
            status: 'misconfigured',
            reason: 'SMTP_FROM is required when SMTP_HOST is set',
        })
    })

    it('refuses an invalid from address', () => {
        const result = resolveSmtpConfig({
            SMTP_HOST: 'smtp.example.com',
            SMTP_FROM: 'not an address',
        })
        expect(result).toMatchObject({
            status: 'misconfigured',
            reason: 'SMTP_FROM is not a valid address',
        })
    })

    it('refuses a line break smuggled through SMTP_FROM', () => {
        const result = resolveSmtpConfig({
            SMTP_HOST: 'smtp.example.com',
            SMTP_FROM: 'alerts@example.com\r\nBcc: attacker@example.com',
        })
        expect(result.status).toBe('misconfigured')
    })

    it('requires user and password together', () => {
        const result = resolveSmtpConfig({
            SMTP_HOST: 'smtp.example.com',
            SMTP_FROM: 'alerts@example.com',
            SMTP_USER: 'deployer',
        })
        expect(result).toMatchObject({
            status: 'misconfigured',
            reason: 'SMTP_USER and SMTP_PASS must be set together',
        })
    })

    it('refuses implicit TLS and STARTTLS together', () => {
        const result = resolveSmtpConfig({
            SMTP_HOST: 'smtp.example.com',
            SMTP_FROM: 'alerts@example.com',
            SMTP_SECURE: 'true',
            SMTP_STARTTLS: 'true',
        })
        expect(result).toMatchObject({
            status: 'misconfigured',
            reason: 'SMTP_SECURE and SMTP_STARTTLS cannot both be true',
        })
    })

    it('defaults to STARTTLS on port 587', () => {
        const result = resolveSmtpConfig({
            SMTP_HOST: 'smtp.example.com',
            SMTP_FROM: 'alerts@example.com',
        })
        expect(result.status).toBe('configured')
        if (result.status !== 'configured') return
        expect(result.config).toMatchObject({
            secure: false,
            starttls: true,
            port: 587,
            user: null,
            pass: null,
        })
    })

    it('defaults implicit TLS to port 465 with no STARTTLS', () => {
        const result = resolveSmtpConfig({
            SMTP_HOST: 'smtp.example.com',
            SMTP_FROM: 'alerts@example.com',
            SMTP_SECURE: 'true',
        })
        expect(result.status).toBe('configured')
        if (result.status !== 'configured') return
        expect(result.config).toMatchObject({
            secure: true,
            starttls: false,
            port: 465,
        })
    })

    it('honours an explicit port and plaintext opt-out', () => {
        const result = resolveSmtpConfig({
            SMTP_HOST: 'mail.internal',
            SMTP_PORT: '2525',
            SMTP_SECURE: 'false',
            SMTP_STARTTLS: 'false',
            SMTP_FROM: 'alerts@example.com',
            SMTP_REPLY_TO: 'Support <support@example.com>',
        })
        expect(result.status).toBe('configured')
        if (result.status !== 'configured') return
        expect(result.config.port).toBe(2525)
        expect(result.config.starttls).toBe(false)
        expect(result.config.replyTo).toEqual({
            name: 'Support',
            address: 'support@example.com',
        })
    })

    it('treats compose empty strings as absent', () => {
        const result = resolveSmtpConfig({
            SMTP_HOST: '',
            SMTP_FROM: '',
            SMTP_USER: '',
            SMTP_PASS: '',
        })
        expect(result.status).toBe('not_configured')
    })

    it('does not trim the password', () => {
        const result = resolveSmtpConfig({
            SMTP_HOST: 'smtp.example.com',
            SMTP_FROM: 'alerts@example.com',
            SMTP_USER: 'deployer',
            SMTP_PASS: '  secret  ',
        })
        expect(result.status).toBe('configured')
        if (result.status !== 'configured') return
        expect(result.config.pass).toBe('  secret  ')
    })

    it('rejects a port outside 1-65535', () => {
        const result = resolveSmtpConfig({
            SMTP_HOST: 'smtp.example.com',
            SMTP_FROM: 'alerts@example.com',
            SMTP_PORT: '70000',
        })
        expect(result.status).toBe('misconfigured')
    })
})

describe('addresses and headers', () => {
    it('accepts a normal address and rejects injection-shaped input', () => {
        expect(isValidEmailAddress('ops@example.com')).toBe(true)
        expect(isValidEmailAddress('ops+alerts@sub.example.com')).toBe(true)
        expect(isValidEmailAddress('ops@example.com\r\nBcc: x@y')).toBe(false)
        expect(isValidEmailAddress('two@@example.com')).toBe(false)
        expect(isValidEmailAddress('no-domain@')).toBe(false)
    })

    it('parses a display name and encodes it in the header', () => {
        const mailbox = parseSmtpMailbox('Opérations <ops@example.com>')
        expect(mailbox).toEqual({
            name: 'Opérations',
            address: 'ops@example.com',
        })

        const config = configured(2525, {
            SMTP_FROM: 'Opérations <ops@example.com>',
        })
        const mime = buildMimeMessage(config, {
            to: ['admin@example.com'],
            subject: 'Résumé',
            text: 'body',
            html: '<p>body</p>',
        })
        expect(mime).toContain('From: =?UTF-8?B?')
        expect(mime).toContain('Subject: =?UTF-8?B?')
        expect(mime).not.toContain('Opérations <ops@example.com>')
    })

    it('refuses a line break in a subject instead of folding it', () => {
        const config = configured(2525)
        expect(() =>
            buildMimeMessage(config, {
                to: ['admin@example.com'],
                subject: 'hello\r\nBcc: attacker@example.com',
                text: 'body',
                html: 'body',
            })
        ).toThrow(SmtpMessageInvalid)
    })

    it('refuses a line break in a recipient', () => {
        const config = configured(2525)
        expect(() =>
            buildMimeMessage(config, {
                to: ['admin@example.com\r\nBcc: attacker@example.com'],
                subject: 'hello',
                text: 'body',
                html: 'body',
            })
        ).toThrow(SmtpMessageInvalid)
    })

    it('dot-stuffs every line that starts with a dot', () => {
        expect(dotStuff('one\r\n.two\r\n..three')).toBe(
            'one\r\n..two\r\n...three'
        )
    })

    it('encodes non-ASCII and reserved characters in quoted-printable', () => {
        expect(encodeQuotedPrintable('a=b\r\né')).toBe('a=3Db\r\n=C3=A9\r\n')
    })

    it('renders text and HTML with the link, escaping markup', () => {
        const rendered = renderNotificationEmail({
            eventType: 'service.down',
            severity: 'critical',
            title: 'Service down <api>',
            body: 'line one\nline two',
            occurredAt: '2026-11-16T10:00:00.000Z',
            link: '/dashboard/services?name="api"&filter=<y>',
        })
        expect(rendered.subject).toBe('Service down <api>')
        expect(rendered.text).toContain('Open in Deployer: /dashboard/services')
        expect(rendered.html).toContain('&lt;api&gt;')
        expect(rendered.html).toContain('&quot;')
        expect(rendered.html).toContain('&amp;')
        expect(rendered.html).not.toContain('<api>')
    })
})

describe('SMTP transport', () => {
    it('sends a multipart alternative message with a unicode subject', async () => {
        const server = await startFakeSmtpServer()
        try {
            const result = await sendSmtpMail(configured(server.port), {
                to: ['ops@example.com'],
                subject: 'Résumé — service down',
                text: 'Service down\n.leading dot\n',
                html: '<p>Service <b>down</b></p>',
            })

            expect(result).toMatchObject({ delivered: true, statusCode: 250 })
            expect(server.messages).toHaveLength(1)
            const message = server.messages[0]
            expect(message?.from).toBe('<alerts@example.com>')
            expect(message?.recipients).toEqual(['<ops@example.com>'])
            expect(message?.data).toContain(
                'Content-Type: multipart/alternative; boundary='
            )
            expect(message?.data).toContain('Content-Type: text/plain')
            expect(message?.data).toContain('Content-Type: text/html')
            expect(message?.data).toContain('Subject: =?UTF-8?B?')
            expect(message?.data).not.toContain('Résumé')
            // The wire form is dot-stuffed before the terminator.
            expect(message?.data).toContain('\r\n..leading')
            expect(message?.data).toContain('text/plain; charset=UTF-8')
        } finally {
            await server.close()
        }
    })

    it('does not attempt AUTH without credentials', async () => {
        const server = await startFakeSmtpServer({ auth: 'plain' })
        try {
            const result = await sendSmtpMail(configured(server.port), {
                to: ['ops@example.com'],
                subject: 'hello',
                text: 'body',
                html: '<p>body</p>',
            })
            expect(result.delivered).toBe(true)
            expect(
                server.commands.some((command) =>
                    command.toUpperCase().startsWith('AUTH ')
                )
            ).toBe(false)
        } finally {
            await server.close()
        }
    })

    it('prefers AUTH PLAIN when both mechanisms are advertised', async () => {
        const server = await startFakeSmtpServer({ auth: 'both' })
        try {
            const result = await sendSmtpMail(
                configured(server.port, {
                    SMTP_USER: 'deployer',
                    SMTP_PASS: 'secret',
                }),
                {
                    to: ['ops@example.com'],
                    subject: 'hello',
                    text: 'body',
                    html: '<p>body</p>',
                }
            )
            expect(result.delivered).toBe(true)
            expect(
                server.commands.some((command) =>
                    command.toUpperCase().startsWith('AUTH PLAIN ')
                )
            ).toBe(true)
            expect(server.commands).not.toContain('AUTH LOGIN')
        } finally {
            await server.close()
        }
    })

    it('authenticates with AUTH LOGIN when that is what the server offers', async () => {
        const server = await startFakeSmtpServer({ auth: 'login' })
        try {
            const result = await sendSmtpMail(
                configured(server.port, {
                    SMTP_USER: 'deployer',
                    SMTP_PASS: 'secret',
                }),
                {
                    to: ['ops@example.com'],
                    subject: 'hello',
                    text: 'body',
                    html: '<p>body</p>',
                }
            )

            expect(result.delivered).toBe(true)
            expect(server.commands).toContain('AUTH LOGIN')
            expect(server.commands).toContain(
                Buffer.from('deployer', 'utf8').toString('base64')
            )
        } finally {
            await server.close()
        }
    })

    it('reports an AUTH failure without the password', async () => {
        const server = await startFakeSmtpServer({
            auth: 'plain',
            rejectAuth: true,
        })
        try {
            const result = await sendSmtpMail(
                configured(server.port, {
                    SMTP_USER: 'deployer',
                    SMTP_PASS: 'super-secret-password',
                }),
                {
                    to: ['ops@example.com'],
                    subject: 'hello',
                    text: 'body',
                    html: '<p>body</p>',
                }
            )

            expect(result.delivered).toBe(false)
            expect(result.statusCode).toBe(535)
            expect(result.error).toContain('535')
            expect(result.error).not.toContain('super-secret-password')
            expect(JSON.stringify(result)).not.toContain(
                'super-secret-password'
            )
        } finally {
            await server.close()
        }
    })

    it('refuses to fall back to plaintext when STARTTLS is required', async () => {
        const server = await startFakeSmtpServer()
        try {
            const result = await sendSmtpMail(
                configured(server.port, { SMTP_STARTTLS: 'true' }),
                {
                    to: ['ops@example.com'],
                    subject: 'hello',
                    text: 'body',
                    html: '<p>body</p>',
                }
            )
            expect(result.delivered).toBe(false)
            expect(result.error).toContain('STARTTLS')
            expect(server.messages).toHaveLength(0)
        } finally {
            await server.close()
        }
    })

    it('times out when the server never greets', async () => {
        const server = await startFakeSmtpServer({ stallGreeting: true })
        try {
            const result = await sendSmtpMail(
                configured(server.port, {}, 100),
                {
                    to: ['ops@example.com'],
                    subject: 'hello',
                    text: 'body',
                    html: '<p>body</p>',
                }
            )
            expect(result.delivered).toBe(false)
            expect(result.error).toContain('did not answer')
        } finally {
            await server.close()
        }
    })

    it('aborts a live session that stalls between phases when the budget runs out', async () => {
        const server = await startFakeSmtpServer({ stallData: true })
        try {
            const started = Date.now()
            const result = await sendSmtpMail(
                // Each phase may take 5 s: only the total budget can stop this.
                configured(server.port, {}, 5_000),
                {
                    to: ['ops@example.com'],
                    subject: 'hello',
                    text: 'body',
                    html: '<p>body</p>',
                },
                { budgetMs: 40 }
            )
            const elapsed = Date.now() - started

            expect(result.delivered).toBe(false)
            expect(result.error).toContain('budget')
            expect(elapsed).toBeLessThan(1_000)
        } finally {
            await server.close()
        }
    })

    it('bounds an oversized reply', async () => {
        const server = await startFakeSmtpServer({ oversizedGreeting: true })
        try {
            const result = await sendSmtpMail(configured(server.port), {
                to: ['ops@example.com'],
                subject: 'hello',
                text: 'body',
                html: '<p>body</p>',
            })
            expect(result.delivered).toBe(false)
            expect(result.error).toContain('size limit')
        } finally {
            await server.close()
        }
    })
})
