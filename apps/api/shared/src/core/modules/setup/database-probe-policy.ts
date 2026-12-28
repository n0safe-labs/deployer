import { lookup } from 'node:dns/promises'

import { Effect } from 'effect'

import {
    classifyAddress,
    isIpLiteral,
    stripBrackets,
} from '@deployer/effect-infra'

import { DatabaseProbeRefused } from './setup.errors'

/** Hostnames that always mean "this machine" or the cloud metadata service, whatever they resolve to. */
const LOCAL_HOSTNAMES = new Set([
    'localhost',
    'metadata',
    'metadata.google.internal',
])

const serverKey = (url: URL): string =>
    `${stripBrackets(url.hostname).toLowerCase()}:${url.port || '5432'}`

const sameDatabaseServer = (url: URL, platformDatabaseUrl: string): boolean => {
    try {
        return serverKey(url) === serverKey(new URL(platformDatabaseUrl))
    } catch {
        return false
    }
}

/**
 * Why a wizard-supplied PostgreSQL URL must not be dialled, or null when it may.
 *
 * The setup probe is PRE-AUTH, so it must not double as a port scanner
 * (SEC-012): only public addresses are reachable, plus the platform's OWN
 * database — which legitimately lives on a loopback/private address inside the
 * cluster. The egress `operatorTarget` policy makes the same call for HTTP
 * probes; PostgreSQL has no HTTP policy, so this is its equivalent.
 */
export const databaseProbeRefusal = (
    databaseUrl: string,
    platformDatabaseUrl: string | null
): string | null => {
    let url: URL
    try {
        url = new URL(databaseUrl)
    } catch {
        return `"${databaseUrl}" is not a valid database URL.`
    }
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
        return `The database URL must start with postgres:// or postgresql:// (got ${url.protocol}).`
    }
    if (
        platformDatabaseUrl !== null &&
        sameDatabaseServer(url, platformDatabaseUrl)
    )
        return null

    const host = stripBrackets(url.hostname).toLowerCase()
    if (host === '') return 'The database URL has no host.'
    if (LOCAL_HOSTNAMES.has(host) || host.endsWith('.localhost')) {
        return `"${host}" is this machine or the cloud metadata service — the setup probe refuses those. Use the database's reachable address.`
    }
    if (!isIpLiteral(host)) return null
    const klass = classifyAddress(host)
    return klass === 'public'
        ? null
        : `${host} is a ${klass} address — the setup probe only reaches public database addresses, or this platform's own database.`
}

/**
 * Refuse a database probe the SSRF policy forbids (SEC-012). A hostname is not
 * an address but it becomes one, so the name the operator typed is resolved too.
 */
export const assertDatabaseProbeAllowed = (
    databaseUrl: string,
    platformDatabaseUrl: string | null
): Effect.Effect<void, DatabaseProbeRefused> =>
    Effect.gen(function* () {
        const refusal = databaseProbeRefusal(databaseUrl, platformDatabaseUrl)
        if (refusal !== null) {
            return yield* Effect.fail(
                new DatabaseProbeRefused({ reason: refusal })
            )
        }

        const host = stripBrackets(new URL(databaseUrl).hostname)
        if (isIpLiteral(host)) return
        // A lookup failure is not a refusal: the pool will report the same name-resolution error with a message the
        // operator can act on.
        // Promise boundary: node:dns/promises has no Effect counterpart; a lookup failure is not a refusal.
        const answers = yield* Effect.tryPromise({
            try: () => lookup(host, { all: true, verbatim: true }),
            catch: (cause) => cause,
        }).pipe(
            Effect.catch(() =>
                Effect.succeed([] as readonly { address: string }[])
            )
        )
        if (
            answers.some(
                (answer) => classifyAddress(answer.address) !== 'public'
            )
        ) {
            return yield* Effect.fail(
                new DatabaseProbeRefused({
                    reason: `"${host}" resolves to a private address, which the setup probe does not reach. Use the database's public address.`,
                })
            )
        }
    })
