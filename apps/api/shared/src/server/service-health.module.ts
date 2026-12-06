import { createModuleContext } from '@deployer/nest-effect'

import { ServiceHealthController } from './service-health.controller'

/**
 * The probes, as a module a service imports.
 *
 * ── WHY THE READINESS PROVIDER IS OPTIONAL ──────────────────────────────────
 * An earlier version declared a default `AlwaysReadyService` as this module's own
 * provider. That silently fought `PreflightModule`, which also binds the token: a
 * service importing both had two providers for one token, and Nest resolved
 * whichever it happened to see — so readiness could report "always ready" while
 * the boot gate had failed, which is the exact contradiction the two exist to
 * make impossible.
 *
 * Resolving it with `@Optional()` removes the conflict: if something bound the
 * port, its verdict is used; if nothing did, the answer is ready (nothing
 * declared a requirement, so there is nothing to fail). No default provider means
 * nothing to collide with.
 *
 * NO providers and NO exports.
 *
 * The readiness port belongs to whoever BINDS it (`PreflightModule`, or the health registry), and that module is the one
 * that exports it. Declaring an export here would make this module claim to provide a token it does not — which Nest
 * rejects at boot with `UnknownExportException`, breaking every service that imports this one.
 *
 * A context module even without Effect services: its metadata is static, so the controller's requirements are derived
 * instead of declared, and `ServiceHealthController`'s `@Optional() SERVICE_READINESS` stays visible to the audit.
 */
export class ServiceHealthModule extends createModuleContext({
    controllers: [ServiceHealthController],
}) {}
