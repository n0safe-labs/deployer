/**
 * Minimal RFC 8555 ACME v2 client over `fetch`.
 *
 * Only the operations platform certificate issuance needs are implemented: directory discovery,
 * account registration/lookup, order creation, authorization/challenge handling, finalize and
 * certificate download. Every failure is an `AcmeProtocolError` naming the step, HTTP status and
 * CA problem detail; nothing is silently retried except one badNonce replay as RFC 8555 allows.
 */
import {
    base64url,
    es256Sign,
    jwkFromPrivateKey,
    jsonToBase64url,
    type AcmeJwk,
} from './acme-csr'

const BAD_NONCE = 'urn:ietf:params:acme:error:badNonce'
const DIRECTORY_TIMEOUT_MS = 10_000

export type AcmeDirectory = {
    readonly newNonce: string
    readonly newAccount: string
    readonly newOrder: string
}

export type AcmeAccountInput = {
    readonly existingAccountUrl: string | null
    readonly email: string
}

export type AcmeChallenge = {
    readonly type: string
    readonly url: string
    readonly token: string
    readonly status?: string
    readonly error?: unknown
}

export type AcmeAuthorization = {
    readonly identifier?: { readonly type: string; readonly value: string }
    readonly status: string
    readonly challenges: AcmeChallenge[]
    readonly wildcard?: boolean
}

export type AcmeOrder = {
    readonly status: string
    readonly authorizations?: string[]
    readonly finalize?: string
    readonly certificate?: string
    readonly error?: unknown
}

export type AcmeOrderCreated = {
    readonly orderUrl: string
    readonly status: string
    readonly authorizations: string[]
    readonly finalize: string
}

export type AcmeClientLike = {
    readonly directory: () => Promise<AcmeDirectory>
    readonly ensureAccount: (
        input: AcmeAccountInput
    ) => Promise<{ readonly accountUrl: string }>
    readonly newOrder: (
        identifiers: readonly string[]
    ) => Promise<AcmeOrderCreated>
    readonly fetchAuthorization: (url: string) => Promise<AcmeAuthorization>
    readonly respondChallenge: (url: string) => Promise<unknown>
    readonly fetchOrder: (url: string) => Promise<AcmeOrder>
    readonly finalizeOrder: (
        finalizeUrl: string,
        csrDer: Buffer
    ) => Promise<AcmeOrder>
    readonly downloadCertificate: (certUrl: string) => Promise<string>
}

export type AcmeProtocolStep =
    | 'directory'
    | 'newNonce'
    | 'newAccount'
    | 'newOrder'
    | 'authorization'
    | 'challenge'
    | 'order'
    | 'finalize'
    | 'certificate'

/** A CA/protocol refusal with the step, HTTP status and problem+json detail. */
export class AcmeProtocolError extends Error {
    constructor(
        readonly step: AcmeProtocolStep,
        readonly status: number,
        readonly detail: string,
        readonly type: string | null = null
    ) {
        super(
            `${step} failed${status > 0 ? ` (HTTP ${String(status)})` : ''}: ${detail}`
        )
        this.name = 'AcmeProtocolError'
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

/** GET an ACME directory and verify it advertises the v2 endpoints. */
export async function probeAcmeDirectory(
    directoryUrl: string,
    fetchImpl: typeof fetch = globalThis.fetch
): Promise<AcmeDirectory> {
    let response: Response
    try {
        response = await fetchImpl(directoryUrl, {
            method: 'GET',
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(DIRECTORY_TIMEOUT_MS),
        })
    } catch (error) {
        throw new AcmeProtocolError(
            'directory',
            0,
            `could not reach ${directoryUrl}: ${describe(error)}`
        )
    }
    const text = await response.text()
    if (!response.ok) {
        const problem = problemFromText(text, response.status)
        throw new AcmeProtocolError(
            'directory',
            response.status,
            problem.detail,
            problem.type
        )
    }
    const body = asRecord(parseJson(text))
    if (
        body === null ||
        typeof body.newNonce !== 'string' ||
        typeof body.newAccount !== 'string' ||
        typeof body.newOrder !== 'string'
    ) {
        throw new AcmeProtocolError(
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

type SignedResponse = {
    readonly status: number
    readonly headers: Headers
    readonly text: string
}

type SignedPostOptions = {
    readonly step: AcmeProtocolStep
    readonly useJwk?: boolean
    readonly accept?: string
}

export type AcmeClientOptions = {
    readonly directoryUrl: string
    readonly accountKeyPem: string
    readonly fetch?: typeof fetch
}

export class AcmeClient implements AcmeClientLike {
    private readonly fetchImpl: typeof fetch
    private directoryPromise: Promise<AcmeDirectory> | null = null
    private nonce: string | null = null
    private kid: string | null = null

    constructor(private readonly options: AcmeClientOptions) {
        this.fetchImpl = options.fetch ?? globalThis.fetch
    }

    directory(): Promise<AcmeDirectory> {
        this.directoryPromise ??= probeAcmeDirectory(
            this.options.directoryUrl,
            this.fetchImpl
        )
        return this.directoryPromise
    }

    async ensureAccount(
        input: AcmeAccountInput
    ): Promise<{ readonly accountUrl: string }> {
        if (input.existingAccountUrl !== null) {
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
            throw new AcmeProtocolError(
                'newAccount',
                response.status,
                'ACME CA did not return an account URL (Location header)'
            )
        }
        this.kid = location
        return { accountUrl: location }
    }

    async newOrder(identifiers: readonly string[]): Promise<AcmeOrderCreated> {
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
            throw new AcmeProtocolError(
                'newOrder',
                response.status,
                'ACME CA did not return an order URL (Location header)'
            )
        }
        const body = this.bodyRecord(response, 'newOrder')
        const authorizations = Array.isArray(body.authorizations)
            ? body.authorizations.filter(
                  (value): value is string => typeof value === 'string'
              )
            : []
        if (typeof body.finalize !== 'string') {
            throw new AcmeProtocolError(
                'newOrder',
                response.status,
                'ACME order response has no finalize URL'
            )
        }
        return {
            orderUrl,
            status: typeof body.status === 'string' ? body.status : 'pending',
            authorizations,
            finalize: body.finalize,
        }
    }

    async fetchAuthorization(url: string): Promise<AcmeAuthorization> {
        const response = await this.signedPostRaw(url, null, {
            step: 'authorization',
        })
        const body = this.bodyRecord(response, 'authorization')
        const challenges = Array.isArray(body.challenges)
            ? body.challenges.flatMap((entry): AcmeChallenge[] => {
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
        }
    }

    async respondChallenge(url: string): Promise<unknown> {
        const response = await this.signedPostRaw(
            url,
            {},
            {
                step: 'challenge',
            }
        )
        return parseJson(response.text)
    }

    async fetchOrder(url: string): Promise<AcmeOrder> {
        const response = await this.signedPostRaw(url, null, { step: 'order' })
        return this.orderFromBody(this.bodyRecord(response, 'order'), response)
    }

    async finalizeOrder(
        finalizeUrl: string,
        csrDer: Buffer
    ): Promise<AcmeOrder> {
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

    async downloadCertificate(certUrl: string): Promise<string> {
        const response = await this.signedPostRaw(certUrl, null, {
            step: 'certificate',
            accept: 'application/pem-certificate-chain',
        })
        const pem = response.text
        if (!pem.includes('-----BEGIN CERTIFICATE-----')) {
            throw new AcmeProtocolError(
                'certificate',
                response.status,
                'ACME certificate download did not return a PEM certificate chain'
            )
        }
        return pem
    }

    private orderFromBody(
        body: Record<string, unknown>,
        response: SignedResponse
    ): AcmeOrder {
        if (typeof body.status !== 'string') {
            throw new AcmeProtocolError(
                'order',
                response.status,
                'ACME order response has no status'
            )
        }
        if (
            body.certificate !== undefined &&
            typeof body.certificate !== 'string'
        ) {
            throw new AcmeProtocolError(
                'order',
                response.status,
                'ACME order certificate URL is not a string'
            )
        }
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
        }
    }

    private bodyRecord(
        response: SignedResponse,
        step: AcmeProtocolStep
    ): Record<string, unknown> {
        const body = asRecord(parseJson(response.text))
        if (body === null) {
            throw new AcmeProtocolError(
                step,
                response.status,
                'ACME response was not a JSON object'
            )
        }
        return body
    }

    private async signedPostRaw(
        url: string,
        payload: object | null,
        options: SignedPostOptions
    ): Promise<SignedResponse> {
        for (let attempt = 0; ; attempt++) {
            const directory = await this.directory()
            const nonce = await this.takeNonce(directory)
            const useJwk = options.useJwk === true
            if (!useJwk && this.kid === null) {
                throw new AcmeProtocolError(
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
                    options.step
                )
            } catch (error) {
                if (
                    error instanceof AcmeProtocolError &&
                    error.type === BAD_NONCE &&
                    attempt === 0
                ) {
                    continue
                }
                throw error
            }
        }
    }

    private async takeNonce(directory: AcmeDirectory): Promise<string> {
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
            throw new AcmeProtocolError(
                'newNonce',
                0,
                `could not fetch a nonce: ${describe(error)}`
            )
        }
        const nonce = response.headers.get('replay-nonce')
        if (!response.ok) {
            throw new AcmeProtocolError(
                'newNonce',
                response.status,
                `ACME newNonce returned HTTP ${String(response.status)}`
            )
        }
        if (nonce === null || nonce === '') {
            throw new AcmeProtocolError(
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
        step: AcmeProtocolStep
    ): Promise<SignedResponse> {
        let response: Response
        try {
            response = await this.fetchImpl(url, init)
        } catch (error) {
            throw new AcmeProtocolError(
                step,
                0,
                `could not reach ${url}: ${describe(error)}`
            )
        }
        const nextNonce = response.headers.get('replay-nonce')
        if (nextNonce !== null && nextNonce !== '') this.nonce = nextNonce
        const text = await response.text()
        if (!response.ok) {
            const problem = problemFromText(text, response.status)
            throw new AcmeProtocolError(
                step,
                response.status,
                problem.detail,
                problem.type
            )
        }
        return {
            status: response.status,
            headers: response.headers,
            text,
        }
    }
}
