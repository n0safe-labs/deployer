import { createServer, type Server, type Socket } from 'node:net'

/**
 * A tiny in-process SMTP server for the transport tests.
 *
 * It implements only the command subset the client speaks: greeting, EHLO,
 * AUTH PLAIN/LOGIN, MAIL/RCPT/DATA and QUIT. It records the wire form exactly as
 * it arrived, so dot-stuffing and header encoding are asserted on real bytes.
 */

export type FakeSmtpOptions = {
    /** Which AUTH mechanism EHLO advertises. Omit for no AUTH. */
    readonly auth?: 'plain' | 'login' | 'both'
    /** Answer AUTH with 535 instead of 235. */
    readonly rejectAuth?: boolean
    /** Accept the connection but never send the 220 greeting. */
    readonly stallGreeting?: boolean
    /** Answer DATA with 354, read the body, then never send the final 250. */
    readonly stallData?: boolean
    /** Send a greeting line larger than the client's reply cap. */
    readonly oversizedGreeting?: boolean
}

export type FakeSmtpMessage = {
    readonly from: string
    readonly recipients: readonly string[]
    readonly data: string
}

export type FakeSmtpServer = {
    readonly port: number
    readonly messages: readonly FakeSmtpMessage[]
    readonly commands: readonly string[]
    readonly close: () => Promise<void>
}

type SessionState = {
    from: string
    recipients: string[]
    authStep: 'none' | 'user' | 'pass'
}

export async function startFakeSmtpServer(
    options: FakeSmtpOptions = {}
): Promise<FakeSmtpServer> {
    const messages: FakeSmtpMessage[] = []
    const commands: string[] = []
    const sockets = new Set<Socket>()
    const server: Server = createServer((socket) => {
        sockets.add(socket)
        socket.on('close', () => sockets.delete(socket))

        let buffer = ''
        let mode: 'command' | 'data' = 'command'
        const state: SessionState = {
            from: '',
            recipients: [],
            authStep: 'none',
        }

        const reply = (line: string): void => {
            socket.write(`${line}\r\n`)
        }

        if (options.oversizedGreeting) {
            socket.write(`220 ${'x'.repeat(20_000)}`)
            return
        }
        if (options.stallGreeting) return
        reply('220 fake.smtp ESMTP')

        const capabilities = (): string[] => {
            const lines = ['250-fake.smtp', '250-SIZE 10485760', '250-8BITMIME']
            if (options.auth === 'plain') lines.push('250-AUTH PLAIN')
            if (options.auth === 'login') lines.push('250-AUTH LOGIN')
            if (options.auth === 'both') lines.push('250-AUTH PLAIN LOGIN')
            lines.push('250 HELP')
            return lines
        }

        const authReply = (): void => {
            if (options.rejectAuth) reply('535 5.7.8 authentication failed')
            else reply('235 2.7.0 authenticated')
        }

        socket.on('data', (chunk) => {
            buffer += chunk.toString('utf8')
            for (;;) {
                if (mode === 'data') {
                    const end = buffer.indexOf('\r\n.\r\n')
                    if (end === -1) return
                    // The body arrived but the server never acknowledges it: a live
                    // session stalled between phases, not a dead one.
                    if (options.stallData === true) return
                    messages.push({
                        from: state.from,
                        recipients: [...state.recipients],
                        data: buffer.slice(0, end),
                    })
                    buffer = buffer.slice(end + 5)
                    state.from = ''
                    state.recipients = []
                    mode = 'command'
                    reply('250 2.0.0 queued')
                    continue
                }

                const end = buffer.indexOf('\r\n')
                if (end === -1) return
                const line = buffer.slice(0, end)
                buffer = buffer.slice(end + 2)
                commands.push(line)
                const upper = line.toUpperCase()

                if (state.authStep === 'user') {
                    state.authStep = 'pass'
                    reply('334 UGFzc3dvcmQ6')
                    continue
                }
                if (state.authStep === 'pass') {
                    state.authStep = 'none'
                    authReply()
                    continue
                }

                if (upper.startsWith('EHLO ')) {
                    for (const capability of capabilities()) reply(capability)
                    continue
                }
                if (upper === 'AUTH LOGIN') {
                    state.authStep = 'user'
                    reply('334 VXNlcm5hbWU6')
                    continue
                }
                if (upper === 'AUTH PLAIN' || upper.startsWith('AUTH PLAIN ')) {
                    authReply()
                    continue
                }
                if (upper.startsWith('MAIL FROM:')) {
                    state.from = line.slice('MAIL FROM:'.length).trim()
                    reply('250 2.1.0 ok')
                    continue
                }
                if (upper.startsWith('RCPT TO:')) {
                    state.recipients.push(line.slice('RCPT TO:'.length).trim())
                    reply('250 2.1.5 ok')
                    continue
                }
                if (upper === 'DATA') {
                    mode = 'data'
                    reply('354 End data with <CR><LF>.<CR><LF>')
                    continue
                }
                if (upper === 'QUIT') {
                    reply('221 2.0.0 bye')
                    socket.end()
                    continue
                }
                if (upper === 'RSET') {
                    state.from = ''
                    state.recipients = []
                    reply('250 2.0.0 reset')
                    continue
                }
                reply('502 5.5.2 command not implemented')
            }
        })
    })

    await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
            server.off('error', reject)
            resolve()
        })
    })

    const address = server.address()
    if (address === null || typeof address === 'string')
        throw new Error('fake SMTP server has no TCP address')

    return {
        port: address.port,
        messages,
        commands,
        close: async (): Promise<void> => {
            for (const socket of sockets) socket.destroy()
            await new Promise<void>((resolve) => {
                server.close(() => {
                    resolve()
                })
            })
        },
    }
}
