/**
 * Dedicated RFC 8555 ACME client for the HTTP-01 solver.
 *
 * The existing reachability DNS-01 client stays untouched; this transport has
 * the same signed JWS semantics plus the facts HTTP-01 needs and the old client
 * does not surface: `Retry-After` headers, order/authorization expiry and
 * lookup-by-key (`newAccount` with `onlyReturnExisting`). All calls go through
 * an injectable `fetch`; tests inject a fake transport and never touch a CA.
 */
import {
    base64url,
    es256Sign,
    jwkFromPrivateKey,
    jsonToBase64url,
    type AcmeJwk,
} from '../reachability/services/certificate-issuance/acme-csr'

const BAD_NONCE = 'urn:ietf:params:acme:error:badNonce'
const DIRECTORY_TIMEOUT_MS = 10_000
const REQUEST_TIMEOUT_MS = 20_000

export type AcmeHttp01TransportStep =
    | 'directory'
    | 'newNonce'
    | 'newAccount'
    | 'newOrder'
    | 'authorization'
    | 'challenge'
    | 'order'
    | 'finalize'
    | 'certificate'

export type AcmeHttp01Directory = {
    readonly newNonce: string
    readonly newAccount: string
    readonly newOrder: string
}

export type AcmeHttp01AccountInput = {
    readonly existingAccountUrl: string | null
    readonly email: string
}

export type AcmeHttp01Challenge = {
    readonly type: string
    readonly url: string
    readonly token: string
    readonly status?: string
    readonly error?: unknown
}

export type AcmeHttp01Authorization = {
    readonly identifier?: {
        readonly type: string
        readonly value: string
    }
    readonly status: string
    readonly challenges: readonly AcmeHttp01Challenge[]
    readonly wildcard?: boolean
    readonly expiresAt?: string
    readonly retryAfterSeconds?: number
}

export type AcmeHttp01Order = {
    readonly status: string
    readonly authorizations?: readonly string[]
    readonly finalize?: string
    readonly certificate?: string
    readonly error?: unknown
    readonly expiresAt?: string
    readonly retryAfterSeconds?: number
}

export type AcmeHttp01OrderCreated = {
    readonly orderUrl: string
    readonly status: string
    readonly authorizations: readonly string[]
    readonly finalize: string
    readonly expiresAt?: string
    readonly retryAfterSeconds?: number
}

export type AcmeHttp01ChallengeResponded = {
    readonly status?: string
    readonly retryAfterSeconds?: number
}

export type AcmeHttp01CertificateDownload = {
    readonly pem: string
    readonly retryAfterSeconds?: number
}

export type AcmeHttp01Transport = {
    readonly directory: () => Promise<AcmeHttp01Directory>
    /** Look up an existing CA account by key (no new registration). */
    readonly lookupAccount?: (email: string) => Promise<string | null>
    readonly ensureAccount: (
        input: AcmeHttp01AccountInput
    ) => Promise<{ readonly accountUrl: string }>
    readonly newOrder: (
        identifiers: readonly string[]
    ) => Promise<AcmeHttp01OrderCreated>
    readonly fetchAuthorization: (
        url: string
    ) => Promise<AcmeHttp01Authorization>
    readonly respondChallenge: (
        url: string
    ) => Promise<AcmeHttp01ChallengeResponded>
    readonly fetchOrder: (url: string) => Promise<AcmeHttp01Order>
    readonly finalizeOrder: (
        finalizeUrl: string,
        csrDer: Buffer
    ) => Promise<AcmeHttp01Order>
    readonly downloadCertificate: (
        certUrl: string
    ) => Promise<AcmeHttp01CertificateDownload>
}

/** Typed CA/protocol failure with step, HTTP status, problem detail and Retry-After. */
export class AcmeHttp01TransportError extends Error {
    constructor(
        readonly step: AcmeHttp01TransportStep,
        readonly status: number,
        readonly detail: string,
        readonly type: string | null = null,
        readonly retryAfterSeconds: number | null = null
    ) {
        super(
            `${step} failed${status > 0 ? ` (HTTP ${String(status)})` : ''}: ${detail}`
        )
        this.name = 'AcmeHttp01TransportError'
    }
}

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

const asRecord = (value: unknown): Record<string, unknown> | null =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text) as unknown
    } catch {
        return null
    }
}

function problemFromText(
    text: string,
    status: number
): { readonly detail: string; readonly type: string | null } {
    const body = asRecord(parseJson(text))
    const detail =
        typeof body?.detail === 'string' && body.detail.length > 0
            ? body.detail
            : `HTTP ${String(status)}`
    const type =
        typeof body?.type === 'string' && body.type.length > 0
            ? body.type
            : null
    return { detail, type }
}

function retryAfterFromHeaders(headers: Headers): number | null {
    const raw = headers.get('retry-after')
    if (raw === null || raw.trim() === '') return null
    const seconds = Number(raw)
    if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.min(86_400, Math.ceil(seconds))
    }
    const date = Date.parse(raw)
    if (!Number.isNaN(date)) {
        return Math.min(
            86_400,
            Math.max(0, Math.ceil((date - Date.now()) / 1000))
        )
    }
    return null
}

function expiresAtFromBody(body: Record<string, unknown>): string | undefined {
    if (typeof body.expires === 'string') {
        const parsed = Date.parse(body.expires)
        if (!Number.isNaN(parsed)) return new Date(parsed).toISOString()
    }
    return undefined
}

export type AcmeHttp01FetchTransportOptions = {
    readonly directoryUrl: string
    readonly accountKeyPem: string
    readonly accountUrl?: string | null
    readonly fetch?: typeof fetch
}

type SignedResponse = {
    readonly status: number
    readonly headers: Headers
    readonly text: string
    readonly retryAfterSeconds: number | null
}

export class AcmeHttp01FetchTransport implements AcmeHttp01Transport {
    private readonly fetchImpl: typeof fetch
    private directoryPromise: Promise<AcmeHttp01Directory> | null = null
    private nonce: string | null = null
    private kid: string | null

    constructor(private readonly options: AcmeHttp01FetchTransportOptions) {
        this.fetchImpl = options.fetch ?? globalThis.fetch
        this.kid = options.accountUrl ?? null
    }

    directory(): Promise<AcmeHttp01Directory> {
        this.directoryPromise ??= this.probeDirectory()
        return this.directoryPromise
    }

    private async probeDirectory(): Promise<AcmeHttp01Directory> {
        let response: Response
        try {
            response = await this.fetchImpl(this.options.directoryUrl, {
                method: 'GET',
                headers: { accept: 'application/json' },
                signal: AbortSignal.timeout(DIRECTORY_TIMEOUT_MS),
            })
        } catch (error) {
            throw new AcmeHttp01TransportError(
                'directory',
                0,
                `could not reach ${this.options.directoryUrl}: ${describe(error)}`
            )
        }
        const text = await response.text()
        if (!response.ok) {
            const problem = problemFromText(text, response.status)
            throw new AcmeHttp01TransportError(
                'directory',
                response.status,
                problem.detail,
                problem.type,
                retryAfterFromHeaders(response.headers)
            )
        }
        const body = asRecord(parseJson(text))
        if (
            body === null ||
            typeof body.newNonce !== 'string' ||
            typeof body.newAccount !== 'string' ||
            typeof body.newOrder !== 'string'
        ) {
            throw new AcmeHttp01TransportError(
                'directory',
                response.status,
                'ACME directory is missing newNonce, newAccount or newOrder'
            )
        }
        return {
            newNonce: body.newNonce,
            newAccount: body.newAccount,
            newOrder: body.newOrder,
        }
    }

    async lookupAccount(email: string): Promise<string | null> {
        const directory = await this.directory()
        const response = await this.signedPostRaw(
            directory.newAccount,
            { onlyReturnExisting: true },
            { step: 'newAccount', useJwk: true },
            true
        )
        if (response.status >= 200 && response.status < 300) {
            const location = response.headers.get('location')
            if (location !== null && location !== '') {
                this.kid = location
                return location
            }
            return null
        }
        if (response.status === 400) {
            const problem = problemFromText(response.text, response.status)
            if (
                problem.type?.includes('accountDoesNotExist') ||
                /account.*does not exist|no account/i.test(problem.detail)
            ) {
                return null
            }
        }
        const problem = problemFromText(response.text, response.status)
        throw new AcmeHttp01TransportError(
            'newAccount',
            response.status,
            problem.detail || `lookup failed for ${email}`,
            problem.type,
            response.retryAfterSeconds
        )
    }

    async ensureAccount(
        input: AcmeHttp01AccountInput
    ): Promise<{ readonly accountUrl: string }> {
        if (
            input.existingAccountUrl !== null &&
            input.existingAccountUrl !== ''
        ) {
            this.kid = input.existingAccountUrl
            return { accountUrl: input.existingAccountUrl }
        }
        const directory = await this.directory()
        const response = await this.signedPostRaw(
            directory.newAccount,
            {
                termsOfServiceAgreed: true,
                contact: [`mailto:${input.email}`],
            },
            { step: 'newAccount', useJwk: true }
        )
        const location = response.headers.get('location')
        if (location === null || location === '') {
            throw new AcmeHttp01TransportError(
                'newAccount',
                response.status,
                'ACME CA did not return an account URL (Location header)',
                null,
                response.retryAfterSeconds
            )
        }
        this.kid = location
        return { accountUrl: location }
    }

    async newOrder(
        identifiers: readonly string[]
    ): Promise<AcmeHttp01OrderCreated> {
        const directory = await this.directory()
        const response = await this.signedPostRaw(
            directory.newOrder,
            {
                identifiers: identifiers.map((value) => ({
                    type: 'dns',
                    value,
                })),
            },
            { step: 'newOrder' }
        )
        const orderUrl = response.headers.get('location')
        if (orderUrl === null || orderUrl === '') {
            throw new AcmeHttp01TransportError(
                'newOrder',
                response.status,
                'ACME CA did not return an order URL (Location header)',
                null,
                response.retryAfterSeconds
            )
        }
        const body = this.bodyRecord(response, 'newOrder')
        const authorizations = Array.isArray(body.authorizations)
            ? body.authorizations.filter(
                  (value): value is string => typeof value === 'string'
              )
            : []
        if (typeof body.finalize !== 'string') {
            throw new AcmeHttp01TransportError(
                'newOrder',
                response.status,
                'ACME order response has no finalize URL',
                null,
                response.retryAfterSeconds
            )
        }
        const expiresAt = expiresAtFromBody(body)
        return {
            orderUrl,
            status: typeof body.status === 'string' ? body.status : 'pending',
            authorizations,
            finalize: body.finalize,
            ...(expiresAt === undefined ? {} : { expiresAt }),
            ...(response.retryAfterSeconds === null
                ? {}
                : { retryAfterSeconds: response.retryAfterSeconds }),
        }
    }

    async fetchAuthorization(url: string): Promise<AcmeHttp01Authorization> {
        const response = await this.signedPostRaw(url, null, {
            step: 'authorization',
        })
        const body = this.bodyRecord(response, 'authorization')
        const challenges = Array.isArray(body.challenges)
            ? body.challenges.flatMap((entry): AcmeHttp01Challenge[] => {
                  const record = asRecord(entry)
                  if (
                      record === null ||
                      typeof record.type !== 'string' ||
                      typeof record.url !== 'string' ||
                      typeof record.token !== 'string'
                  ) {
                      return []
                  }
                  return [
                      {
                          type: record.type,
                          url: record.url,
                          token: record.token,
                          ...(typeof record.status === 'string'
                              ? { status: record.status }
                              : {}),
                          ...(record.error !== undefined
                              ? { error: record.error }
                              : {}),
                      },
                  ]
              })
            : []
        const identifier = asRecord(body.identifier)
        const expiresAt = expiresAtFromBody(body)
        return {
            ...(identifier !== null &&
            typeof identifier.type === 'string' &&
            typeof identifier.value === 'string'
                ? {
                      identifier: {
                          type: identifier.type,
                          value: identifier.value,
                      },
                  }
                : {}),
            status: typeof body.status === 'string' ? body.status : 'pending',
            challenges,
            ...(body.wildcard === true ? { wildcard: true } : {}),
            ...(expiresAt === undefined ? {} : { expiresAt }),
            ...(response.retryAfterSeconds === null
                ? {}
                : { retryAfterSeconds: response.retryAfterSeconds }),
        }
    }

    async respondChallenge(url: string): Promise<AcmeHttp01ChallengeResponded> {
        const response = await this.signedPostRaw(
            url,
            {},
            { step: 'challenge' }
        )
        const body = asRecord(parseJson(response.text))
        return {
            ...(typeof body?.status === 'string'
                ? { status: body.status }
                : {}),
            ...(response.retryAfterSeconds === null
                ? {}
                : { retryAfterSeconds: response.retryAfterSeconds }),
        }
    }

    async fetchOrder(url: string): Promise<AcmeHttp01Order> {
        const response = await this.signedPostRaw(url, null, { step: 'order' })
        return this.orderFromBody(this.bodyRecord(response, 'order'), response)
    }

    async finalizeOrder(
        finalizeUrl: string,
        csrDer: Buffer
    ): Promise<AcmeHttp01Order> {
        const response = await this.signedPostRaw(
            finalizeUrl,
            { csr: base64url(csrDer) },
            { step: 'finalize' }
        )
        return this.orderFromBody(
            this.bodyRecord(response, 'finalize'),
            response
        )
    }

    async downloadCertificate(
        certUrl: string
    ): Promise<AcmeHttp01CertificateDownload> {
        const response = await this.signedPostRaw(certUrl, null, {
            step: 'certificate',
            accept: 'application/pem-certificate-chain',
        })
        const pem = response.text
        if (!pem.includes('-----BEGIN CERTIFICATE-----')) {
            throw new AcmeHttp01TransportError(
                'certificate',
                response.status,
                'ACME certificate download did not return a PEM certificate chain',
                null,
                response.retryAfterSeconds
            )
        }
        return {
            pem,
            ...(response.retryAfterSeconds === null
                ? {}
                : { retryAfterSeconds: response.retryAfterSeconds }),
        }
    }

    private orderFromBody(
        body: Record<string, unknown>,
        response: SignedResponse
    ): AcmeHttp01Order {
        if (typeof body.status !== 'string') {
            throw new AcmeHttp01TransportError(
                'order',
                response.status,
                'ACME order response has no status',
                null,
                response.retryAfterSeconds
            )
        }
        if (
            body.certificate !== undefined &&
            typeof body.certificate !== 'string'
        ) {
            throw new AcmeHttp01TransportError(
                'order',
                response.status,
                'ACME order certificate URL is not a string',
                null,
                response.retryAfterSeconds
            )
        }
        const expiresAt = expiresAtFromBody(body)
        return {
            status: body.status,
            ...(Array.isArray(body.authorizations)
                ? {
                      authorizations: body.authorizations.filter(
                          (value): value is string => typeof value === 'string'
                      ),
                  }
                : {}),
            ...(typeof body.finalize === 'string'
                ? { finalize: body.finalize }
                : {}),
            ...(typeof body.certificate === 'string'
                ? { certificate: body.certificate }
                : {}),
            ...(body.error !== undefined ? { error: body.error } : {}),
            ...(expiresAt === undefined ? {} : { expiresAt }),
            ...(response.retryAfterSeconds === null
                ? {}
                : { retryAfterSeconds: response.retryAfterSeconds }),
        }
    }

    private bodyRecord(
        response: SignedResponse,
        step: AcmeHttp01TransportStep
    ): Record<string, unknown> {
        const body = asRecord(parseJson(response.text))
        if (body === null) {
            throw new AcmeHttp01TransportError(
                step,
                response.status,
                'ACME response was not a JSON object',
                null,
                response.retryAfterSeconds
            )
        }
        return body
    }

    private async signedPostRaw(
        url: string,
        payload: object | null,
        options: {
            readonly step: AcmeHttp01TransportStep
            readonly useJwk?: boolean
            readonly accept?: string
        },
        allowNonOk = false
    ): Promise<SignedResponse> {
        for (let attempt = 0; ; attempt++) {
            const directory = await this.directory()
            const nonce = await this.takeNonce(directory)
            const useJwk = options.useJwk === true
            if (!useJwk && this.kid === null) {
                throw new AcmeHttp01TransportError(
                    options.step,
                    0,
                    'ACME account is not registered'
                )
            }
            const protectedHeader: Record<string, unknown> = {
                alg: 'ES256',
                nonce,
                url,
            }
            if (useJwk) {
                protectedHeader.jwk = jwkFromPrivateKey(
                    this.options.accountKeyPem
                ) satisfies AcmeJwk
            } else {
                protectedHeader.kid = this.kid
            }
            const protectedB64 = jsonToBase64url(protectedHeader)
            const payloadB64 = payload === null ? '' : jsonToBase64url(payload)
            const signature = es256Sign(
                `${protectedB64}.${payloadB64}`,
                this.options.accountKeyPem
            )
            try {
                return await this.send(
                    url,
                    {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/jose+json',
                            accept: options.accept ?? 'application/json',
                        },
                        body: JSON.stringify({
                            protected: protectedB64,
                            payload: payloadB64,
                            signature,
                        }),
                    },
                    options.step,
                    allowNonOk
                )
            } catch (error) {
                if (
                    error instanceof AcmeHttp01TransportError &&
                    error.type === BAD_NONCE &&
                    attempt === 0
                ) {
                    continue
                }
                throw error
            }
        }
    }

    private async takeNonce(directory: AcmeHttp01Directory): Promise<string> {
        if (this.nonce !== null) {
            const value = this.nonce
            this.nonce = null
            return value
        }
        let response: Response
        try {
            response = await this.fetchImpl(directory.newNonce, {
                method: 'HEAD',
            })
        } catch (error) {
            throw new AcmeHttp01TransportError(
                'newNonce',
                0,
                `could not fetch a nonce: ${describe(error)}`
            )
        }
        const nonce = response.headers.get('replay-nonce')
        if (!response.ok) {
            throw new AcmeHttp01TransportError(
                'newNonce',
                response.status,
                `ACME newNonce returned HTTP ${String(response.status)}`,
                null,
                retryAfterFromHeaders(response.headers)
            )
        }
        if (nonce === null || nonce === '') {
            throw new AcmeHttp01TransportError(
                'newNonce',
                response.status,
                'ACME newNonce response carried no Replay-Nonce header'
            )
        }
        return nonce
    }

    private async send(
        url: string,
        init: RequestInit,
        step: AcmeHttp01TransportStep,
        allowNonOk: boolean
    ): Promise<SignedResponse> {
        let response: Response
        try {
            response = await this.fetchImpl(url, {
                ...init,
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            })
        } catch (error) {
            throw new AcmeHttp01TransportError(
                step,
                0,
                `could not reach ${url}: ${describe(error)}`
            )
        }
        const nextNonce = response.headers.get('replay-nonce')
        if (nextNonce !== null && nextNonce !== '') this.nonce = nextNonce
        const text = await response.text()
        const retryAfterSeconds = retryAfterFromHeaders(response.headers)
        if (!response.ok && !allowNonOk) {
            const problem = problemFromText(text, response.status)
            throw new AcmeHttp01TransportError(
                step,
                response.status,
                problem.detail,
                problem.type,
                retryAfterSeconds
            )
        }
        return {
            status: response.status,
            headers: response.headers,
            text,
            retryAfterSeconds,
        }
    }
}
