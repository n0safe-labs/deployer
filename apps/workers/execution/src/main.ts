/**
 * Standalone execution worker app/service process entry point.
 *
 * Owns the local `./app.module` (the worker job definitions live in this app;
 * the local module composes the runtime tier root). Env defaults are set BEFORE
 * any dynamic import so every module that reads `DEPLOYER_PROCESS_ROLE` /
 * `DEPLOYER_WORKER_SCOPE` at import time — `workerRuntimeProviders('execution', ...)`
 * in the local module and `isWorkerProcess('execution')` in the runtime tier root —
 * evaluates for the standalone execution worker app/service. Static imports would
 * run before this body, so only dynamic imports are used here.
 */
const NAME = 'svc-execution-worker'
const ONCE =
    process.argv.includes('--once') || process.env.WORKER_RUN_ONCE === '1'

const main = async (): Promise<void> => {
    process.env.DEPLOYER_PROCESS_ROLE ??= 'worker'
    process.env.DEPLOYER_WORKER_SCOPE ??= 'execution'
    if (ONCE) process.env.WORKER_RUN_ONCE = '1'

    await import('@deployer/shared/core/observability/register')
    await import('reflect-metadata')
    await import('@orpc/effect/extensions/effect')
    // The oRPC context augmentation (`context.request`, `context.auth`), imported
    // for its side effect as the same module identity shared code resolves.
    await import('@deployer/shared/core/orpc/context')
    // Adds `effect/context` to `DefaultInitialContext` for `.effect()` handlers.

    const { logger } = await import('@n0safe-labs/logger')
    const appLog = logger.scope(NAME)

    const { workerServicePort } = await import('@deployer/env')
    const { assertRequirementsMet } = await import('@deployer/nest-effect')
    const { waitForGate } = await import('@deployer/orchestrator')
    const {
        DEPENDENCIES,
        DependencyNotReadyError,
        bootstrapWorkerService,
        createGateWaitLog,
        getBootId,
    } = await import('@deployer/shared/server')

    // Dynamic import after env defaults: the local worker module composes the
    // runtime tier root and adds the execution worker runtime providers in this process.
    const { ExecutionWorkerModule } = await import('./app.module')

    if (ONCE) {
        const { runWorkerOnce } = await import('@deployer/shared/server')
        try {
            const { processed } = await runWorkerOnce(ExecutionWorkerModule)
            appLog.info('one-shot worker run complete', {
                app: NAME,
                scope: 'execution',
                processed,
            })
            return
        } catch (error: unknown) {
            appLog.error('one-shot worker run failed', {
                app: NAME,
                scope: 'execution',
                error: error instanceof Error ? error.message : String(error),
            })
            process.exit(1)
        }
    }

    const PORT = workerServicePort('execution')

    try {
        /**
         * The strict requirement gate: the worker root only compiles when its
         * composed domain modules have every forwarded requirement resolved.
         */
        const rootModule = assertRequirementsMet(ExecutionWorkerModule)

        const gateUrl = process.env.ORCHESTRATOR_URL
        if (gateUrl !== undefined && gateUrl !== '') {
            await waitForGate({
                baseUrl: gateUrl,
                service: 'runtime',
                log: createGateWaitLog(NAME),
            })
        }

        await bootstrapWorkerService({
            rootModule,
            port: PORT,
            name: NAME,
            dependencies: DEPENDENCIES.platform,
        })

        // Deliberately no service-mesh membership and no API route surface: the
        // worker runs queue jobs + background loops behind health probes only and
        // reaches svc-jobs over direct service DNS like tier clients.
    } catch (error: unknown) {
        // A missing dependency is a KNOWN, reportable condition — not an unhandled
        // boot crash. Exit 5 (the documented "dependency unavailable" code) so the
        // orchestrator and the swarm branch on it without parsing a stack trace.
        const errorName = error instanceof Error ? error.name : typeof error
        const errorMessage = (
            error instanceof Error ? error.message : String(error)
        ).slice(0, 500)
        if (error instanceof DependencyNotReadyError) {
            appLog.error(errorMessage, {
                app: NAME,
                bootId: getBootId(),
                errorName,
                errorMessage,
            })
            process.exit(5)
        }
        appLog.error('boot failed', {
            app: NAME,
            bootId: getBootId(),
            errorName,
            errorMessage,
        })
        process.exit(1)
    }
}

void main()
