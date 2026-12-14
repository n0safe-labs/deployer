import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { TierProvisioningFailed } from './provisioning.errors'

import type { ApiServiceProvisioner } from './api-service-provisioner/api-service-provisioner.service'
import type {
    TierImageOverrides,
    TierVersionOverrides,
} from './services-tier-provisioner/services-tier-provisioner.service'

/** What a successful provision reports to setup. */
export interface Provisioned {
    readonly apiUrl: string
    readonly services: string[]
}

export type ProvisioningShape = {
    readonly provision: (
        managedWeb: boolean | null,
        // Absent means "schedule the tags this process's environment names"; a
        // single-service upgrade supplies one app's image and version, nothing else.
        imageOverrides?: TierImageOverrides,
        versionOverrides?: TierVersionOverrides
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
class ProvisioningServiceImpl {
    private inFlight: Promise<Provisioned> | null = null

    constructor(private readonly api: ApiServiceProvisioner['Service']) {}

    provision(
        managedWeb: boolean | null,
        imageOverrides: TierImageOverrides = {},
        versionOverrides: TierVersionOverrides = {}
    ): Effect.Effect<Provisioned, TierProvisioningFailed> {
        return fromAbortable(
            () => this.once(managedWeb, imageOverrides, versionOverrides),
            (error) =>
                new TierProvisioningFailed({
                    reason:
                        error instanceof Error ? error.message : String(error),
                })
        )
    }

    private once(
        managedWeb: boolean | null,
        imageOverrides: TierImageOverrides,
        versionOverrides: TierVersionOverrides
    ): Promise<Provisioned> {
        if (this.inFlight !== null) return this.inFlight

        this.inFlight = this.api
            .ensureTier(managedWeb, imageOverrides, versionOverrides)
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
>()('orchestrator/ProvisioningService') {
    static readonly live = ProvisioningServiceImpl
}
