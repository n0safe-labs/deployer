import type { Credentials } from './credentials'

/**
 * The OAuth device grant (RFC 8628) against the API's Better Auth surface.
 *
 * `POST /api/auth/device/code` starts it, `POST /api/auth/device/token` is
 * polled at the advertised interval. The CLI never sees a password.
 */
export type DeviceCodeGrant = {
    readonly device_code: string
    readonly user_code: string
    readonly verification_uri: string
    readonly verification_uri_complete?: string
    readonly expires_in: number
    readonly interval: number
}

export type DeviceTokenResult = {
    readonly access_token?: string
    readonly token_type?: string
    readonly error?: string
    readonly error_description?: string
}

export type LoginOptions = {
    readonly apiUrl: string
    readonly clientId?: string
    readonly fetchImpl?: typeof fetch
    readonly sleep?: (ms: number) => Promise<void>
    readonly onPrompt?: (grant: DeviceCodeGrant) => void
    readonly now?: () => number
}

const DEVICE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code'

/** The API origin exactly as the caller named it; no env fallback here. */
function authBase(apiUrl: string): string {
    return apiUrl.replace(/\/+$/, '')
}

export async function requestDeviceCode(
    options: LoginOptions
): Promise<DeviceCodeGrant> {
    const doFetch = options.fetchImpl ?? fetch
    const response = await doFetch(
        `${authBase(options.apiUrl)}/api/auth/device/code`,
        {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                client_id: options.clientId ?? 'deployer-cli',
            }),
        }
    )
    if (!response.ok) {
        throw new Error(
            `The API refused the device code (${String(response.status)}): ${await response.text()}`
        )
    }
    return (await response.json()) as DeviceCodeGrant
}

export async function pollDeviceToken(
    options: LoginOptions,
    grant: DeviceCodeGrant
): Promise<{ result: DeviceTokenResult; response: Response }> {
    const doFetch = options.fetchImpl ?? fetch
    const response = await doFetch(
        `${authBase(options.apiUrl)}/api/auth/device/token`,
        {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                grant_type: DEVICE_GRANT_TYPE,
                device_code: grant.device_code,
                client_id: options.clientId ?? 'deployer-cli',
            }),
        }
    )
    return {
        result: (await response.json().catch(() => ({}))) as DeviceTokenResult,
        response,
    }
}

/** Reads both credential carriers a successful grant may use. */
export function extractCredentials(
    apiUrl: string,
    result: DeviceTokenResult,
    response: Response
): Credentials {
    const setCookies =
        typeof response.headers.getSetCookie === 'function'
            ? response.headers.getSetCookie()
            : []
    const cookie =
        setCookies.length > 0
            ? setCookies
                  .map((header) => header.split(';')[0] ?? '')
                  .filter((pair) => pair.includes('='))
                  .join('; ')
            : undefined

    const credentials: Credentials = {
        apiUrl,
        token: result.access_token,
        cookie: cookie === undefined || cookie === '' ? undefined : cookie,
        loggedInAt: new Date().toISOString(),
    }
    if (credentials.token === undefined && credentials.cookie === undefined) {
        throw new Error(
            'The API approved the login but returned neither a token nor a session cookie'
        )
    }
    return credentials
}

/**
 * The full flow. Returns credentials when approved; throws with the API's
 * reason when denied, expired or slow.
 */
export async function loginWithDeviceFlow(
    options: LoginOptions
): Promise<Credentials> {
    const grant = await requestDeviceCode(options)
    options.onPrompt?.(grant)

    const doSleep =
        options.sleep ??
        ((ms: number) =>
            new Promise<void>((resolve) => setTimeout(resolve, ms)))
    const now = options.now ?? Date.now
    // A human who has not approved in five minutes is not going to; do not
    // silently poll for the grant's whole 30-minute lifetime.
    const deadline = Math.min(
        now() + grant.expires_in * 1000,
        now() + 5 * 60_000
    )
    let intervalMs = Math.max(grant.interval, 1) * 1000

    while (now() < deadline) {
        const { result, response } = await pollDeviceToken(options, grant)
        if (
            response.ok &&
            (result.access_token !== undefined ||
                response.headers.getSetCookie().length > 0)
        ) {
            return extractCredentials(options.apiUrl, result, response)
        }
        switch (result.error) {
            case undefined:
                return extractCredentials(options.apiUrl, result, response)
            case 'authorization_pending':
                break
            case 'slow_down':
                intervalMs += 5_000
                break
            case 'access_denied':
                throw new Error('The login was denied')
            case 'expired_token':
                throw new Error(
                    'The device code expired; run `deployer login` again'
                )
            default:
                throw new Error(
                    result.error_description ??
                        `The login failed: ${result.error}`
                )
        }
        await doSleep(intervalMs)
    }
    throw new Error('The device code expired; run `deployer login` again')
}
