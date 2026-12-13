import { randomUUID } from 'node:crypto'
import { connect as netConnect, isIP, type Socket } from 'node:net'
import { connect as tlsConnect, type TLSSocket } from 'node:tls'

/**
 * The in-repo SMTP client used by the `email` notification channel.
 *
 * ── WHY NOT A MAIL LIBRARY ──────────────────────────────────────────────────
 * A notification is one small multipart message with no attachments, no queue and
 * no templating. Pulling in nodemailer would add a dependency whose surface —
 * plugins, transports, DKIM, pools — is mostly unused and whose configuration is
 * another place a password can leak. This client speaks the small, auditable
 * subset the dispatcher needs.
 *
 * ── CONFIG IS A RESULT, NOT A BOOT FAILURE ──────────────────────────────────
 * SMTP is optional. `resolveSmtpConfig` returns `not_configured` / `misconfigured`
 * with a named reason instead of throwing, so an install without mail keeps
 * working and an `email` channel records an honest failed delivery.
 */

const DEFAULT_TIMEOUT_MS = 10_000
/** A notification is tiny; the client refuses to buffer an unbounded reply. */
const MAX_REPLY_BYTES = 16_384
const MAX_REPLY_LINES = 100
/** Bounds what one delivery may put on the wire (memory + server policy). */
export const MAX_MESSAGE_BYTES = 1_048_576

export type SmtpMailbox = {
    readonly name: string | null
    readonly address: string
}

export type SmtpConfig = {
    readonly host: string
    readonly port: number
    /** Implicit TLS from the first byte (usually port 465). */
    readonly secure: boolean
    /** Issue STARTTLS after EHLO (usually port 587). */
    readonly starttls: boolean
    readonly user: string | null
    readonly pass: string | null
    readonly from: SmtpMailbox
    readonly replyTo: SmtpMailbox | null
    readonly timeoutMs: number
    readonly clientName: string
}

export type SmtpConfigResult =
    | { readonly status: 'configured'; readonly config: SmtpConfig }
    | { readonly status: 'not_configured'; readonly reason: string }
    | { readonly status: 'misconfigured'; readonly reason: string }

export type SmtpMessage = {
    readonly to: readonly string[]
    readonly subject: string
    readonly text: string
    readonly html: string
}

export type SmtpSendResult = {
    readonly delivered: boolean
    readonly statusCode?: number
    readonly error?: string
}

/** Every variable the transport reads. A record or an EnvService-like getter works. */
export type SmtpEnvSource =
    | Readonly<Record<string, unknown>>
    | { readonly get: (key: string) => unknown }

const readEnv = (source: SmtpEnvSource, key: string): unknown => {
    const getter = (source as { readonly get?: unknown }).get
    if (typeof getter === 'function')
        return (source as { readonly get: (key: string) => unknown }).get(key)
    return (source as Readonly<Record<string, unknown>>)[key]
}

const nonEmptyText = (value: unknown): string | null => {
    if (typeof value === 'number') return String(value)
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed === '' ? null : trimmed
}

type BooleanParse =
    | { readonly value: boolean }
    | { readonly value?: never; readonly invalid: true }

const parseBoolean = (value: unknown): BooleanParse | null => {
    if (value === undefined || value === null || value === '') return null
    if (typeof value === 'boolean') return { value }
    if (typeof value === 'number') {
        if (value === 1) return { value: true }
        if (value === 0) return { value: false }
        return { invalid: true }
    }
    if (typeof value !== 'string') return { invalid: true }
    const token = value.trim().toLowerCase()
    if (['1', 'true', 'yes', 'on'].includes(token)) return { value: true }
    if (['0', 'false', 'no', 'off'].includes(token)) return { value: false }
    return { invalid: true }
}

const hasControl = (value: string): boolean => {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code < 0x20 || code === 0x7f) return true
    }
    return false
}

const isValidHostname = (host: string): boolean => {
    if (isIP(host) !== 0) return true
    if (host.length === 0 || host.length > 253) return false
    if (host.includes('..')) return false
    return /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(host)
}

const LOCAL_PART = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/
const DOMAIN_PART =
    /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/

/** Pragmatic RFC 5322 address check: no display name, no line breaks, no surprises. */
export function isValidEmailAddress(address: string): boolean {
    if (address.length === 0 || address.length > 254) return false
    const at = address.lastIndexOf('@')
    if (at <= 0 || at === address.length - 1) return false
    if (address.indexOf('@') !== at) return false
    const local = address.slice(0, at)
    const domain = address.slice(at + 1)
    if (local.length > 64) return false
    if (local.startsWith('.') || local.endsWith('.') || local.includes('..'))
        return false
    return LOCAL_PART.test(local) && DOMAIN_PART.test(domain)
}

/** `Name <mail@example.com>` or a bare address. Invalid input returns null. */
export function parseSmtpMailbox(raw: string): SmtpMailbox | null {
    const value = raw.trim()
    if (value === '' || hasControl(value)) return null

    const angled = /^(.+)<([^<>]+)>$/.exec(value)
    const address = (angled?.[2] ?? value).trim()
    if (!isValidEmailAddress(address)) return null

    const rawName = angled?.[1]?.trim() ?? ''
    const name =
        rawName === ''
            ? null
            : rawName.replace(/^"(.*)"$/, '$1').replace(/\\(["\\])/g, '$1')
    return { name, address }
}

/** Trim, drop blanks and deduplicate case-insensitively, preserving the first spelling. */
export function normalizeRecipients(
    values: readonly string[]
): readonly string[] {
    const seen = new Set<string>()
    const recipients: string[] = []
    for (const raw of values) {
        const address = raw.trim()
        if (address === '') continue
        const key = address.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        recipients.push(address)
    }
    return recipients
}

function resolvePort(
    raw: unknown,
    secure: boolean,
    starttls: boolean
): number | null {
    if (raw === undefined || raw === null || raw === '') {
        if (secure) return 465
        return starttls ? 587 : 25
    }
    if (typeof raw !== 'string' && typeof raw !== 'number') return null
    const text = String(raw).trim()
    if (!/^\d+$/.test(text)) return null
    const port = Number(text)
    return Number.isInteger(port) && port >= 1 && port <= 65_535 ? port : null
}

/**
 * Read SMTP configuration and classify it.
 *
 * Missing host is `not_configured` (the feature is off); anything present but
 * inconsistent is `misconfigured`, naming the rule that failed and never echoing
 * a secret value.
 */
export function resolveSmtpConfig(
    source: SmtpEnvSource,
    options: {
        readonly timeoutMs?: number
        readonly clientName?: string
    } = {}
): SmtpConfigResult {
    const host = nonEmptyText(readEnv(source, 'SMTP_HOST'))
    if (host === null)
        return {
            status: 'not_configured',
            reason: 'SMTP_HOST is not set',
        }
    if (!isValidHostname(host))
        return {
            status: 'misconfigured',
            reason: 'SMTP_HOST is not a valid hostname',
        }

    const secureParse = parseBoolean(readEnv(source, 'SMTP_SECURE'))
    if (secureParse !== null && 'invalid' in secureParse)
        return {
            status: 'misconfigured',
            reason: 'SMTP_SECURE must be a boolean',
        }
    const secure = secureParse?.value ?? false

    const starttlsParse = parseBoolean(readEnv(source, 'SMTP_STARTTLS'))
    if (starttlsParse !== null && 'invalid' in starttlsParse)
        return {
            status: 'misconfigured',
            reason: 'SMTP_STARTTLS must be a boolean',
        }
    // An install that only sets SMTP_HOST gets encryption by default; plaintext
    // requires explicitly turning STARTTLS off.
    const starttls = starttlsParse?.value ?? !secure
    if (secure && starttls)
        return {
            status: 'misconfigured',
            reason: 'SMTP_SECURE and SMTP_STARTTLS cannot both be true',
        }

    const port = resolvePort(readEnv(source, 'SMTP_PORT'), secure, starttls)
    if (port === null)
        return {
            status: 'misconfigured',
            reason: 'SMTP_PORT must be an integer between 1 and 65535',
        }

    const fromRaw = nonEmptyText(readEnv(source, 'SMTP_FROM'))
    if (fromRaw === null)
        return {
            status: 'misconfigured',
            reason: 'SMTP_FROM is required when SMTP_HOST is set',
        }
    const from = parseSmtpMailbox(fromRaw)
    if (from === null)
        return {
            status: 'misconfigured',
            reason: 'SMTP_FROM is not a valid address',
        }

    const replyToRaw = nonEmptyText(readEnv(source, 'SMTP_REPLY_TO'))
    const replyTo = replyToRaw === null ? null : parseSmtpMailbox(replyToRaw)
    if (replyToRaw !== null && replyTo === null)
        return {
            status: 'misconfigured',
            reason: 'SMTP_REPLY_TO is not a valid address',
        }

    const user = nonEmptyText(readEnv(source, 'SMTP_USER'))
    const passValue = readEnv(source, 'SMTP_PASS')
    // Passwords are not trimmed: a leading/trailing space can be intentional.
    const pass =
        typeof passValue === 'string' && passValue !== '' ? passValue : null
    if ((user === null) !== (pass === null))
        return {
            status: 'misconfigured',
            reason: 'SMTP_USER and SMTP_PASS must be set together',
        }
    if (user !== null && hasControl(user))
        return {
            status: 'misconfigured',
            reason: 'SMTP_USER contains a control character',
        }

    return {
        status: 'configured',
        config: {
            host,
            port,
            secure,
            starttls,
            user,
            pass,
            from,
            replyTo,
            timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
            clientName: options.clientName ?? 'deployer.localhost',
        },
    }
}

/** SMTP requires CRLF on every line; accept whatever the caller wrote. */
export function canonicalizeCrlf(value: string): string {
    return value.replace(/\r\n|\r|\n/g, '\r\n')
}

/** Prefix a leading dot on every line, so DATA cannot terminate early. */
export function dotStuff(value: string): string {
    return value.replace(/(^|\r\n)\./g, '$1..')
}

/**
 * Quoted-printable, deliberately simple: encode spaces, tabs, `=`, control bytes
 * and anything non-ASCII; soft-wrap at 75 characters. This keeps the body 7-bit
 * safe and leaves a line-starting `.` visible to the dot-stuffing step.
 */
export function encodeQuotedPrintable(value: string): string {
    const bytes = Buffer.from(canonicalizeCrlf(value), 'utf8')
    let output = ''
    let line = ''

    const flush = (): void => {
        output += `${line}\r\n`
        line = ''
    }

    for (const byte of bytes) {
        if (byte === 0x0d) continue
        if (byte === 0x0a) {
            flush()
            continue
        }
        const token =
            byte === 0x3d ||
            byte === 0x20 ||
            byte === 0x09 ||
            byte < 0x20 ||
            byte > 0x7e
                ? `=${byte.toString(16).toUpperCase().padStart(2, '0')}`
                : String.fromCharCode(byte)
        if (line.length + token.length > 75) {
            output += `${line}=\r\n`
            line = ''
        }
        line += token
    }
    if (line.length > 0) flush()
    return output
}

const escapeHtml = (value: string): string =>
    value.replace(
        /[&<>"']/g,
        (character) =>
            (
                ({
                    '&': '&amp;',
                    '<': '&lt;',
                    '>': '&gt;',
                    '"': '&quot;',
                    "'": '&#39;',
                }) as const
            )[character as '&' | '<' | '>' | '"' | "'"]
    )

/** Only same-origin paths and http(s) links may become an anchor. */
const safeLink = (link: string | null): string | null => {
    if (link === null) return null
    if (/^https?:\/\//i.test(link)) return link
    if (link.startsWith('/') && !link.startsWith('//')) return link
    return null
}

const encodeHeaderWords = (value: string): string => {
    if (/^[\x20-\x7e]*$/.test(value)) {
        if (/[()<>@,;:\\".[\]]/.test(value))
            return `"${value.replace(/(["\\])/g, '\\$1')}"`
        return value
    }
    return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`
}

export class SmtpMessageInvalid extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'SmtpMessageInvalid'
    }
}

const assertHeaderValue = (value: string, field: string): void => {
    if (/[\r\n]/.test(value))
        throw new SmtpMessageInvalid(`email ${field} contains a line break`)
}

export type RenderedEmail = {
    readonly subject: string
    readonly text: string
    readonly html: string
}

/**
 * The channel-neutral message as text + HTML. Everything is escaped: a service
 * name or event payload is untrusted input, never markup.
 */
export function renderNotificationEmail(message: {
    readonly eventType: string
    readonly severity: string
    readonly title: string
    readonly body: string
    readonly occurredAt: string
    readonly link: string | null
}): RenderedEmail {
    const subject = message.title.replace(/[\r\n]+/g, ' ').trim()
    const link = safeLink(message.link)
    const facts = [
        `Event: ${message.eventType}`,
        `Severity: ${message.severity}`,
        `Occurred: ${message.occurredAt}`,
        ...(link === null ? [] : [`Open in Deployer: ${link}`]),
    ]

    const text = [subject, '', message.body, '', ...facts, ''].join('\n')
    const html = [
        '<!doctype html>',
        '<html><body>',
        `<h2>${escapeHtml(subject)}</h2>`,
        `<p>${escapeHtml(message.body).replace(/\r?\n/g, '<br>')}</p>`,
        ...(link === null
            ? []
            : [`<p><a href="${escapeHtml(link)}">Open in Deployer</a></p>`]),
        `<p><small>${facts
            .filter((fact) => !fact.startsWith('Open in Deployer:'))
            .map((fact) => escapeHtml(fact))
            .join('<br>')}</small></p>`,
        '</body></html>',
    ].join('')

    return { subject, text, html }
}

const encodeMailboxHeader = (mailbox: SmtpMailbox): string => {
    const address = `<${mailbox.address}>`
    if (mailbox.name === null) return address
    return `${encodeHeaderWords(mailbox.name)} ${address}`
}

/**
 * Build the RFC 5322 message. `to`, `subject` and names are validated here;
 * a line break in a header is refused, never silently folded away.
 */
export function buildMimeMessage(
    config: SmtpConfig,
    message: SmtpMessage,
    now: Date = new Date(),
    boundary = `deployer-${randomUUID()}`
): string {
    const recipients = message.to.map((recipient) => {
        const mailbox = parseSmtpMailbox(recipient)
        if (mailbox === null)
            throw new SmtpMessageInvalid(
                'email recipient is not a valid address'
            )
        return encodeMailboxHeader(mailbox)
    })
    if (recipients.length === 0)
        throw new SmtpMessageInvalid('email message has no recipients')

    assertHeaderValue(message.subject, 'subject')
    const subject = /[^\x20-\x7e]/.test(message.subject)
        ? `=?UTF-8?B?${Buffer.from(message.subject, 'utf8').toString('base64')}?=`
        : message.subject
    const domain = config.from.address.slice(
        config.from.address.lastIndexOf('@') + 1
    )

    const headers = [
        `From: ${encodeMailboxHeader(config.from)}`,
        `To: ${recipients.join(', ')}`,
        ...(config.replyTo === null
            ? []
            : [`Reply-To: ${encodeMailboxHeader(config.replyTo)}`]),
        `Subject: ${subject}`,
        `Date: ${now.toUTCString()}`,
        `Message-ID: <${randomUUID()}@${domain}>`,
        'MIME-Version: 1.0',
        `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ]

    const body = [
        `--${boundary}`,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: quoted-printable',
        '',
        encodeQuotedPrintable(message.text),
        `--${boundary}`,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: quoted-printable',
        '',
        encodeQuotedPrintable(message.html),
        `--${boundary}--`,
        '',
    ].join('\r\n')

    return `${headers.join('\r\n')}\r\n\r\n${body}`
}

export class SmtpProtocolError extends Error {
    constructor(
        readonly phase: string,
        message: string,
        readonly code?: number
    ) {
        super(message)
        this.name = 'SmtpProtocolError'
    }
}

type SmtpReply = {
    readonly code: number
    readonly lines: readonly string[]
}

/**
 * One socket, one response reader. Replies are line-oriented; the reader rejects
 * a reply that exceeds the byte/line cap instead of buffering forever.
 */
class SmtpSession {
    private buffer = ''
    private waiter: {
        readonly resolve: (reply: SmtpReply) => void
        readonly reject: (error: Error) => void
    } | null = null
    private failure: Error | null = null

    constructor(
        private readonly socket: Socket,
        private readonly timeoutMs: number
    ) {
        socket.setTimeout(timeoutMs)
        socket.on('data', this.onData)
        socket.on('error', this.onError)
        socket.on('close', this.onClose)
        socket.on('timeout', this.onTimeout)
    }

    private readonly onData = (chunk: Buffer): void => {
        this.buffer += chunk.toString('utf8')
        if (Buffer.byteLength(this.buffer, 'utf8') > MAX_REPLY_BYTES) {
            this.fail(
                new SmtpProtocolError(
                    'reply',
                    'SMTP reply exceeded the size limit'
                )
            )
            return
        }
        this.pump()
    }

    private readonly onError = (error: Error): void => {
        this.fail(
            new SmtpProtocolError(
                'connection',
                `SMTP connection failed: ${error.message}`
            )
        )
    }

    private readonly onClose = (): void => {
        this.fail(
            new SmtpProtocolError(
                'connection',
                'SMTP server closed the connection'
            )
        )
    }

    private readonly onTimeout = (): void => {
        this.fail(
            new SmtpProtocolError(
                'timeout',
                `SMTP server did not answer within ${String(this.timeoutMs)}ms`
            )
        )
    }

    private fail(error: Error): void {
        if (this.failure !== null) return
        this.failure = error
        const waiter = this.waiter
        this.waiter = null
        waiter?.reject(error)
        this.socket.destroy()
    }

    /** Stop the session from outside its current phase: the overall-budget watchdog. */
    abort(reason: Error): void {
        this.fail(reason)
    }

    private pump(): void {
        if (this.waiter === null || this.failure !== null) return
        const reply = this.takeReply()
        if (reply === null) return
        const waiter = this.waiter
        this.waiter = null
        waiter.resolve(reply)
    }

    private takeReply(): SmtpReply | null {
        let cursor = 0
        let code: number | null = null
        const lines: string[] = []

        for (;;) {
            const end = this.buffer.indexOf('\r\n', cursor)
            if (end === -1) return null
            const line = this.buffer.slice(cursor, end)
            if (line.length < 3 || !/^\d{3}/.test(line)) {
                this.fail(
                    new SmtpProtocolError('reply', 'malformed SMTP reply')
                )
                return null
            }
            const lineCode = Number(line.slice(0, 3))
            if (code === null) code = lineCode
            else if (lineCode !== code) {
                this.fail(
                    new SmtpProtocolError(
                        'reply',
                        'SMTP reply mixed status codes'
                    )
                )
                return null
            }
            lines.push(line.slice(4))
            if (lines.length > MAX_REPLY_LINES) {
                this.fail(
                    new SmtpProtocolError(
                        'reply',
                        'SMTP reply has too many lines'
                    )
                )
                return null
            }
            cursor = end + 2
            if (line.charAt(3) !== '-') {
                this.buffer = this.buffer.slice(cursor)
                return { code, lines }
            }
        }
    }

    private write(data: string): Promise<void> {
        if (this.failure !== null) return Promise.reject(this.failure)
        return new Promise((resolve, reject) => {
            this.socket.write(data, 'utf8', (error) => {
                if (error === undefined || error === null) resolve()
                else
                    reject(
                        new SmtpProtocolError(
                            'connection',
                            `SMTP write failed: ${error.message}`
                        )
                    )
            })
        })
    }

    readReply(): Promise<SmtpReply> {
        if (this.failure !== null) return Promise.reject(this.failure)
        const ready = this.takeReply()
        if (ready !== null) return Promise.resolve(ready)
        return new Promise((resolve, reject) => {
            this.waiter = { resolve, reject }
            this.pump()
        })
    }

    async exchange(line: string, phase: string): Promise<SmtpReply> {
        if (/[\r\n]/.test(line))
            throw new SmtpProtocolError(
                phase,
                'SMTP command contains a line break'
            )
        await this.write(`${line}\r\n`)
        return this.readReply()
    }

    async command(
        line: string,
        expected: readonly number[],
        phase: string
    ): Promise<SmtpReply> {
        const reply = await this.exchange(line, phase)
        this.expect(reply, expected, phase)
        return reply
    }

    expect(reply: SmtpReply, expected: readonly number[], phase: string): void {
        if (expected.includes(reply.code)) return
        throw new SmtpProtocolError(
            phase,
            `SMTP ${phase} failed with status ${String(reply.code)}`,
            reply.code
        )
    }

    async ehlo(clientName: string): Promise<ReadonlySet<string>> {
        const reply = await this.command(`EHLO ${clientName}`, [250], 'ehlo')
        const capabilities = new Set<string>()
        for (const line of reply.lines) {
            for (const token of line.trim().split(/\s+/)) {
                if (token === '') continue
                const upper = token.toUpperCase()
                capabilities.add(upper)
                if (upper.startsWith('AUTH='))
                    capabilities.add(upper.slice('AUTH='.length))
            }
        }
        return capabilities
    }

    async authenticate(
        user: string,
        pass: string,
        capabilities: ReadonlySet<string>
    ): Promise<void> {
        if (capabilities.has('PLAIN')) {
            const token = Buffer.from(`\0${user}\0${pass}`, 'utf8').toString(
                'base64'
            )
            let reply = await this.exchange(`AUTH PLAIN ${token}`, 'auth')
            if (reply.code === 334) reply = await this.exchange(token, 'auth')
            this.expect(reply, [235], 'auth')
            return
        }
        if (capabilities.has('LOGIN')) {
            let reply = await this.exchange('AUTH LOGIN', 'auth')
            this.expect(reply, [334], 'auth')
            reply = await this.exchange(
                Buffer.from(user, 'utf8').toString('base64'),
                'auth'
            )
            this.expect(reply, [334], 'auth')
            reply = await this.exchange(
                Buffer.from(pass, 'utf8').toString('base64'),
                'auth'
            )
            this.expect(reply, [235], 'auth')
            return
        }
        throw new SmtpProtocolError(
            'auth',
            'SMTP server does not advertise AUTH PLAIN or AUTH LOGIN'
        )
    }

    async sendData(payload: string): Promise<SmtpReply> {
        await this.write(
            payload.endsWith('\r\n') ? `${payload}.\r\n` : `${payload}\r\n.\r\n`
        )
        return this.readReply()
    }

    /** Detach before handing the raw socket to `tls.connect`. */
    releaseForTls(): Socket {
        this.detach()
        if (this.buffer.length > 0) {
            this.socket.destroy()
            throw new SmtpProtocolError(
                'starttls',
                'SMTP server sent unexpected data before TLS'
            )
        }
        return this.socket
    }

    private detach(): void {
        this.socket.off('data', this.onData)
        this.socket.off('error', this.onError)
        this.socket.off('close', this.onClose)
        this.socket.off('timeout', this.onTimeout)
        this.socket.setTimeout(0)
    }

    async quit(): Promise<void> {
        await this.command('QUIT', [221], 'quit')
    }

    close(): void {
        this.detach()
        this.socket.destroy()
    }
}

const tlsServername = (host: string): string | undefined =>
    isIP(host) === 0 ? host : undefined

function openSocket(
    config: SmtpConfig,
    timeoutMs = config.timeoutMs
): Promise<Socket> {
    return new Promise((resolve, reject) => {
        const socket = config.secure
            ? tlsConnect({
                  host: config.host,
                  port: config.port,
                  servername: tlsServername(config.host),
              })
            : netConnect({ host: config.host, port: config.port })

        const timer = setTimeout(() => {
            socket.destroy()
            reject(
                new SmtpProtocolError(
                    'connection',
                    `SMTP connection to ${config.host}:${String(config.port)} timed out`
                )
            )
        }, timeoutMs)

        const onError = (error: Error): void => {
            clearTimeout(timer)
            reject(
                new SmtpProtocolError(
                    'connection',
                    `SMTP connection failed: ${error.message}`
                )
            )
        }
        socket.once('error', onError)
        socket.once(config.secure ? 'secureConnect' : 'connect', () => {
            clearTimeout(timer)
            socket.off('error', onError)
            socket.setNoDelay(true)
            resolve(socket)
        })
    })
}

function upgradeToTls(
    socket: Socket,
    config: SmtpConfig,
    timeoutMs = config.timeoutMs
): Promise<TLSSocket> {
    return new Promise((resolve, reject) => {
        const secure = tlsConnect({
            socket,
            servername: tlsServername(config.host),
        })
        const timer = setTimeout(() => {
            secure.destroy()
            reject(
                new SmtpProtocolError(
                    'starttls',
                    'SMTP TLS handshake timed out'
                )
            )
        }, timeoutMs)

        const onError = (error: Error): void => {
            clearTimeout(timer)
            reject(
                new SmtpProtocolError(
                    'starttls',
                    `SMTP TLS handshake failed: ${error.message}`
                )
            )
        }
        secure.once('error', onError)
        secure.once('secureConnect', () => {
            clearTimeout(timer)
            secure.off('error', onError)
            secure.setNoDelay(true)
            resolve(secure)
        })
    })
}

const describeFailure = (error: unknown): string => {
    if (error instanceof SmtpProtocolError) return error.message
    if (error instanceof SmtpMessageInvalid) return error.message
    return 'SMTP delivery failed'
}

/**
 * Deliver one message. Transport failures are RETURNED, not thrown: the dispatcher
 * records them and lets the outbox retry, exactly like an HTTP channel.
 *
 * `budgetMs` bounds the WHOLE delivery, not one phase: every phase timeout is
 * clamped to what is left and one unref'd watchdog aborts the live session when
 * the budget runs out. Without it, each of the 8-13 phases gets the per-phase
 * timeout and a stalled server can hold the request far past any proxy deadline.
 *
 * No command line, credential, header value or body ever appears in the error: an
 * SMTP rejection is reported as its phase and numeric status only.
 */
export async function sendSmtpMail(
    config: SmtpConfig,
    message: SmtpMessage,
    options: { readonly budgetMs?: number } = {}
): Promise<SmtpSendResult> {
    const budgetMs = options.budgetMs
    const deadline =
        budgetMs === undefined ? null : Date.now() + Math.max(1, budgetMs)
    /** The phase timeout: the configured limit, clamped to what the budget has left. */
    const phaseTimeoutMs = (): number =>
        deadline === null
            ? config.timeoutMs
            : Math.max(1, Math.min(config.timeoutMs, deadline - Date.now()))
    let session: SmtpSession | null = null
    let watchdog: ReturnType<typeof setTimeout> | null = null
    try {
        const mime = buildMimeMessage(config, message)
        if (Buffer.byteLength(mime, 'utf8') > MAX_MESSAGE_BYTES)
            throw new SmtpMessageInvalid(
                'email message exceeds the SMTP size limit'
            )

        const socket = await openSocket(config, phaseTimeoutMs())
        session = new SmtpSession(socket, phaseTimeoutMs())
        if (deadline !== null && budgetMs !== undefined) {
            watchdog = setTimeout(
                () => {
                    session?.abort(
                        new SmtpProtocolError(
                            'deadline',
                            `SMTP delivery exceeded its ${String(budgetMs)}ms budget`
                        )
                    )
                },
                Math.max(1, deadline - Date.now())
            )
            watchdog.unref()
        }

        const greeting = await session.readReply()
        session.expect(greeting, [220], 'greeting')

        let capabilities = await session.ehlo(config.clientName)
        if (config.starttls) {
            if (!capabilities.has('STARTTLS'))
                throw new SmtpProtocolError(
                    'starttls',
                    'SMTP server does not advertise STARTTLS'
                )
            await session.command('STARTTLS', [220], 'starttls')
            const raw = session.releaseForTls()
            const secure = await upgradeToTls(raw, config, phaseTimeoutMs())
            session = new SmtpSession(secure, phaseTimeoutMs())
            capabilities = await session.ehlo(config.clientName)
        }

        if (config.user !== null && config.pass !== null)
            await session.authenticate(config.user, config.pass, capabilities)

        await session.command(
            `MAIL FROM:<${config.from.address}>`,
            [250],
            'mail from'
        )
        for (const recipient of message.to)
            await session.command(
                `RCPT TO:<${recipient}>`,
                [250, 251, 252],
                'rcpt to'
            )
        await session.command('DATA', [354], 'data')

        const payload = dotStuff(canonicalizeCrlf(mime))
        const accepted = await session.sendData(payload)
        session.expect(accepted, [250], 'data')

        // A failed QUIT does not undo an accepted message. A watchdog firing while
        // QUIT is in flight is swallowed here too: the message is already queued.
        try {
            await session.quit()
        } catch {
            // The message is already queued.
        }
        return { delivered: true, statusCode: accepted.code }
    } catch (error) {
        const protocol = error instanceof SmtpProtocolError ? error : null
        return {
            delivered: false,
            ...(protocol?.code === undefined
                ? {}
                : { statusCode: protocol.code }),
            error: describeFailure(error),
        }
    } finally {
        // Clear before closing: a timer that fired while the socket was being
        // released must not abort the session after the attempt is recorded.
        if (watchdog !== null) clearTimeout(watchdog)
        session?.close()
    }
}
