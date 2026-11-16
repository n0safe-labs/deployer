import { Context, Effect } from 'effect'

import { TierProvisioningFailed } from './provisioning.errors'

import type { ApiServiceProvisioner } from './api-service-provisioner.service'

/** What a successful provision reports to setup. */
export interface Provisioned {
    readonly apiUrl: string
    readonly services: string[]
}

export type ProvisioningShape = {
    readonly provision: (
        managedWeb: boolean | null
    ) => Effect.Effect<Provisioned, TierProvisioningFailed>
}

/**
 * Owns the one-shot act of putting the tier on the cluster.
 *
 * ── WHY THE IN-FLIGHT GUARD ─────────────────────────────────────────────────
 * `provision` and `handover` both reach this service, and setup retries. Two
 * overlapping runs would compare and update the same specs concurrently, so the
 * second call JOINS the first instead of starting a second convergence. The slot
 * clears when the run settles: provisioning is idempotent, so a later retry must
 * be allowed to converge again.
 */
export class ProvisioningServiceImpl {
    private inFlight: Promise<Provisioned> | null = null

    constructor(private readonly api: ApiServiceProvisioner['Service']) {}

    provision(
        managedWeb: boolean | null
    ): Effect.Effect<Provisioned, TierProvisioningFailed> {
        return Effect.tryPromise({
            try: () => this.once(managedWeb),
            catch: (error) =>
                new TierProvisioningFailed({
                    reason: error instanceof Error ? error.message : String(error),
                }),
        })
    }

    private once(managedWeb: boolean | null): Promise<Provisioned> {
        if (this.inFlight !== null) return this.inFlight

        this.inFlight = this.api
            .ensureTier(managedWeb)
            .then((tier) => ({
                apiUrl: tier.url,
                services: [...tier.services],
            }))
            .finally(() => {
                this.inFlight = null
            })
        return this.inFlight
    }
}

/** The tag: what the module provides and a consumer asks for (`ProvisioningService["Service"]` is its type). */
export class ProvisioningService extends Context.Service<
    ProvisioningService,
    ProvisioningShape
>()('orchestrator/ProvisioningService') {}

/** The one way to build it — the module's `useFactory` and a spec both call this. */
export const makeProvisioningService = (
    ...args: ConstructorParameters<typeof ProvisioningServiceImpl>
): ProvisioningServiceImpl => new ProvisioningServiceImpl(...args)
