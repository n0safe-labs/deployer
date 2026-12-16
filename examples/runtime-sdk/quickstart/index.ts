/**
 * Quickstart: call the local Deployer Runtime API from a deployed workload.
 *
 * Run on a deployed workload:
 *   bun --bun examples/runtime-sdk/quickstart/index.ts
 *
 * In your own app import from '@deployer/runtime-sdk' instead of the relative
 * source path below.
 */
import {
    PlatformAbsentError,
    RuntimeClient,
    isRuntimeError,
} from '../../../packages/runtime-sdk/src/index.ts'

const runtime = new RuntimeClient({
    // Defaults to DEPLOYER_RUNTIME_SOCKET then /run/deployer-runtime/runtime.sock.
    ...(process.env.DEPLOYER_RUNTIME_SOCKET === undefined
        ? {}
        : { socketPath: process.env.DEPLOYER_RUNTIME_SOCKET }),
    ...(process.env.DEPLOYER_RUNTIME_TOKEN === undefined
        ? {}
        : { token: process.env.DEPLOYER_RUNTIME_TOKEN }),
    tokenFile: '/run/deployer-runtime/token',
    timeoutMs: 30_000,
})

async function main(): Promise<void> {
    if (!runtime.isAvailable()) {
        console.error(
            'Runtime is not available (missing socket or token). Run this inside a deployed workload or set DEPLOYER_RUNTIME_SOCKET/DEPLOYER_RUNTIME_TOKEN.'
        )
        process.exitCode = 2
        return
    }

    const info = await runtime.info()
    console.log(
        `runtime protocol ${String(info.protocolVersion)} (${String(info.minProtocolVersion)}..${String(info.maxProtocolVersion)}) features=${info.features.join(',')}`
    )

    const me = await runtime.whoami()
    console.log(
        `workload=${me.workloadId} service=${me.serviceId} env=${me.environment} scopes=${me.scopes.join(',')}`
    )

    const config = await runtime.config.all()
    console.log(
        `config revision=${config.revision} keys=${Object.keys(config.env).join(',')}`
    )

    const evaluation = await runtime.flags.evaluate('checkout.new', {
        fallback: false,
    })
    console.log(
        `flag checkout.new value=${JSON.stringify(evaluation.value)} source=${evaluation.source}`
    )

    for await (const line of runtime.logs.stream(
        { level: 'info', follow: false },
        { signal: AbortSignal.timeout(10_000) }
    )) {
        console.log(`${line.at} ${line.level} ${line.text}`)
        break
    }
}

try {
    await main()
} catch (error) {
    if (error instanceof PlatformAbsentError) {
        console.error(
            `Platform absent (${error.envVar}): this process is not running on Deployer.`
        )
        process.exitCode = 2
    } else if (isRuntimeError(error)) {
        console.error(
            `Runtime error kind=${error.kind} code=${error.code ?? '(none)'} status=${String(error.status ?? '(none)')}: ${error.message}`
        )
        process.exitCode = 1
    } else {
        throw error
    }
} finally {
    await runtime.close()
}
