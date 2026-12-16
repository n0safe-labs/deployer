/**
 * Peer discovery + workload assertion example.
 *
 * 1. Resolves another service through the runtime discovery procedure.
 * 2. Mints a short-lived, audience-bound peer assertion for the target service
 *    through the typed RuntimeClient (`POST /api/v1/auth/peer-assertion`,
 *    scope `auth.peer`).
 * 3. Verifies that assertion through `POST /api/v1/auth/peer/verify`
 *    (scope `auth.verify`) when this workload is the assertion target.
 *
 * The assertion is audience-bound (`peer` by default) and short-lived; the raw
 * assertion is never printed.
 *
 * Run on a deployed workload:
 *   bun --bun examples/runtime-sdk/peer-discovery/index.ts
 *
 * In your own app import from '@deployer/runtime-sdk' instead of the relative
 * source path below.
 */
import {
    PlatformAbsentError,
    RuntimeClient,
    RuntimeHttpError,
    isRuntimeError,
} from '../../../packages/runtime-sdk/src/index.ts'

const serviceName = process.env.DEPLOYER_PEER_SERVICE ?? 'worker'
const audience = process.env.DEPLOYER_PEER_AUDIENCE ?? 'peer'
const targetServiceId =
    process.env.DEPLOYER_PEER_TARGET_SERVICE_ID ?? 'svc_worker'
const scopes = (process.env.DEPLOYER_PEER_SCOPES ?? 'peer.read')
    .split(',')
    .map((scope) => scope.trim())
    .filter((scope) => scope !== '')

const runtime = new RuntimeClient({
    ...(process.env.DEPLOYER_RUNTIME_TOKEN_FILE === undefined
        ? {}
        : { tokenFile: process.env.DEPLOYER_RUNTIME_TOKEN_FILE }),
    timeoutMs: 15_000,
})

try {
    if (!runtime.isAvailable()) {
        throw new PlatformAbsentError(
            process.env.DEPLOYER_RUNTIME_TOKEN === undefined &&
                process.env.DEPLOYER_RUNTIME_SOCKET !== undefined
                ? 'DEPLOYER_RUNTIME_TOKEN'
                : 'DEPLOYER_RUNTIME_SOCKET'
        )
    }

    if (process.env.DEPLOYER_PEER_WAIT === '1') {
        await runtime.discovery.waitFor(serviceName, { timeoutMs: 10_000 })
    }
    const service = await runtime.discovery.resolve({
        params: { name: serviceName },
    })
    console.log(
        `discovery ${service.name} endpoint=${service.endpoint} healthy=${String(service.healthy)}`
    )

    const minted = await runtime.peer.assertion(
        {
            audience,
            targetServiceId,
            scopes,
            ttlSeconds: 60,
        },
        {
            idempotencyKey:
                process.env.DEPLOYER_IDEMPOTENCY_KEY ??
                'peer-assertion-example',
        }
    )
    console.log(
        `minted peer assertion audience=${minted.audience} target=${minted.targetServiceId} expiresAt=${minted.expiresAt} keyId=${minted.keyId}`
    )

    // Only verify when this workload is the assertion's target. The raw
    // assertion is never printed.
    if (targetServiceId === (process.env.DEPLOYER_SERVICE_ID ?? '')) {
        const verified = await runtime.peer.verify({
            assertion: minted.assertion,
            audience,
        })
        console.log(
            `verified peer assertion source=${verified.sourceServiceId} target=${verified.targetServiceId} scopes=${verified.scopes.join(',')}`
        )
    }
} catch (error) {
    if (error instanceof PlatformAbsentError) {
        console.error(`UNAVAILABLE [missing-platform] ${error.message}`)
        process.exitCode = 2
    } else if (
        error instanceof RuntimeHttpError &&
        (error.code === 'NOT_FOUND' || error.code === 'FAILED_PRECONDITION')
    ) {
        console.error(
            `UNAVAILABLE [peer-auth-unsupported] This node agent did not accept the peer assertion procedure (${error.code}).`
        )
        process.exitCode = 2
    } else if (isRuntimeError(error)) {
        console.error(
            `RUNTIME_ERROR [${error.code ?? error.kind}] ${error.message}`
        )
        process.exitCode = 1
    } else {
        console.error(error)
        process.exitCode = 1
    }
} finally {
    await runtime.close()
}
