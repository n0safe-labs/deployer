import { NestFactory } from '@nestjs/core'
import { ExpressAdapter } from '@nestjs/platform-express'
import express from 'express'

import { createViteAssetsMiddleware } from '@n0safe-labs/vite-assets'

import { assertRequirementsMet } from '@deployer/nest-effect'

import { SetupAppModule } from './app.module'
import { setupEnvSchema } from './config/env/env.schema'
import { createSetupAuthProxy } from './middleware/setup-auth-proxy'

import type { NestApplicationOptions } from '@nestjs/common'

/**
 * The ONE place the setup app's Nest configuration is decided.
 *
 * WHY A SHARED FACTORY RATHER THAN CONFIG IN `main.ts`
 * `main.ts` and `compile.ts` must build the SAME application. If each declared
 * its own `NestFactory` options, a check that passes in `compile.ts` would say
 * nothing about what `main.ts` actually starts — the two could drift silently
 * (a different `snapshot` flag, a forgotten `abortOnError`, a logger level) and
 * the compile check would keep reporting green.
 *
 * So the configuration lives here, and both entry points consume it:
 *
 *   main.ts     -> createSetupApp() then `.listen(port)`
 *   compile.ts  -> createSetupApp() then `.close()`
 *
 * The factory returns a real application (not an initialised one), so the
 * caller decides whether to listen or to close.
 */

/**
 * Read config through the app's own schema rather than raw `process.env`.
 *
 * The schema still owns `NODE_ENV` and `ORCHESTRATOR_URL`; the rest of the
 * onboarding keys moved to the orchestrator's `apiEnvSchema`.
 */
export const setupEnv = setupEnvSchema.parse(process.env)

/**
 * The root, accepted only once every module's requirement set is empty.
 *
 * Every root in the platform goes through this gate (`bootstrapApiServer` does it for the tier); setup booted with a
 * plain `NestFactory.create`, so its modules were type-checked as context modules but nothing ever asserted the result.
 * Wrapping it here means both entry points (`main.ts`, `compile.ts`) get the same guarantee, and a controller that
 * yields a service its module does not export is a compile error instead of a runtime surprise.
 */
const SetupRootModule = assertRequirementsMet(SetupAppModule)

/**
 * The port the setup app binds. Exported so `main.ts` can log it.
 *
 * `SETUP_APP_PORT` belongs to the orchestrator's contract (`apiEnvSchema`): its
 * ingress writes the wizard's backend URL with the same value. Duplicating the
 * key in both schemas is what this move avoids, so the one consumer left here
 * validates the single number it reads.
 */
export const SETUP_PORT = (() => {
    const port = Number(process.env.SETUP_APP_PORT ?? 3016)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(
            `SETUP_APP_PORT must be an integer between 1 and 65535 (got ${process.env.SETUP_APP_PORT ?? ''})`
        )
    }
    return port
})()

/**
 * `NestFactory` options, shared by every entry point.
 *
 * `snapshot` is off in production: it exists to make a dev boot legible, and it
 * costs a trace of the whole bootstrap on every start.
 */
export function setupAppOptions(): NestApplicationOptions {
    return {
        snapshot: setupEnv.NODE_ENV !== 'production',
    }
}

/**
 * Create the setup application, UNSTARTED.
 *
 * Deliberately not `NestFactory.createApplicationContext`: that skips the HTTP
 * adapter, so `compile.ts` would validate a different construction path than
 * `main.ts` uses. This returns exactly what `main.ts` listens on.
 */
export async function createSetupApp() {
    // The Express instance is built here so the SSR wizard's client bundle can be
    // proxied BEFORE Nest's router. The assets are not app routes — they must not
    // reach the controller layer, and they must not be refused by anything that
    // wraps it (the wizard is pre-auth, but its own bundle is static output).
    //
    // 5174 is THIS app's Vite dev server; the API's is 5173. Without this the
    // wizard renders but every asset 404s, because the SSR template emits
    // `/vite/@vite/client` and nothing is listening for it.
    const server = express()
    server.use(express.json())
    server.use(createViteAssetsMiddleware({ port: 5174 }))

    // `/api/auth/*` is served by the API but reached through THIS host: the
    // wizard's sign-in step calls it with a relative path (see `views/lib/auth.ts`),
    // so it lands on whichever origin served the page. Without this the operator's
    // final step failed with `Cannot POST /api/auth/sign-in/email` — and, because
    // the sign-in precedes the trigger, the run then reported the API as
    // unreachable, which described the symptom rather than the cause.
    //
    // Mounted BEFORE the Nest router for the same reason as the asset proxy: it is
    // not an app route, and the API does not exist yet when the first call arrives.
    //
    // The API address is read from the environment rather than the app's schema:
    // the key now belongs to the orchestrator's contract (`apiEnvSchema`), and
    // duplicating it in both schemas is what this move avoids. `SETUP_API_URL`
    // already names the service the deployment schedules, so the trailing-slash
    // trim is the whole normalization needed by this proxy.
    const configuredApiUrl = process.env.SETUP_API_URL
    const apiBaseUrl =
        configuredApiUrl === undefined || configuredApiUrl === ''
            ? null
            : configuredApiUrl.replace(/\/+$/, '')
    if (apiBaseUrl !== null) {
        server.use(createSetupAuthProxy(apiBaseUrl))
    }

    const app = await NestFactory.create(
        SetupRootModule,
        new ExpressAdapter(server),
        setupAppOptions()
    )
    app.enableShutdownHooks()
    return app
}

/**
 * Build the module graph WITHOUT an HTTP adapter, for the `compile.ts` gate.
 *
 * `createApplicationContext` resolves every module, provider and
 * `onModuleInit` — the class of failure `tsc` cannot see — while binding no
 * port. `NestFactory.create` would do the same PLUS stand up an Express
 * server, which the check has no use for: it exists to prove the graph
 * assembles, and a bound socket is a runtime concern that would also make the
 * check unable to run next to a live dev stack.
 *
 * It shares `setupAppOptions()`, so the one configuration both entry points
 * depend on cannot drift between them.
 */
export async function createCompileContext() {
    return NestFactory.createApplicationContext(
        SetupRootModule,
        setupAppOptions()
    )
}

/** Where an operator should point a browser — the public host, not the port. */
export function setupPublicUrl(): string {
    // Not in this app's schema any more (the orchestrator owns it); the public
    // hostname still has to match the prefix the deployment was created with.
    const prefix = process.env.DEPLOYER_PREFIX ?? ''
    return prefix === ''
        ? 'setup.deployer.localhost'
        : `setup.${prefix}.deployer.localhost`
}
