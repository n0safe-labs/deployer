import { hostname } from 'node:os'

import { Logger } from '@nestjs/common'
import { Context, Effect } from 'effect'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import type { SwarmOverlayNetworkRequest } from '@deployer/contracts-entities'
import type { DockerEngineShape } from '@deployer/docker'
import { platformOverlayForPrefix } from '@deployer/docker'
import { apiServiceName } from '@deployer/env'
import { EnvService } from '@deployer/shared/config/env/env.module'

import {
    ServicesTierProvisioner,
    type TierImageOverrides,
    type TierVersionOverrides,
} from '../services-tier-provisioner/services-tier-provisioner.service'

/** What provisioning came to: the BFF's address on the overlay, and the apps that were converged. */
export interface ProvisionedTier {
    readonly url: string
    readonly serviceName: string
    readonly services: readonly string[]
}

/**
 * Creates the microservices tier the platform hands over to.
 *
 * ── THE ONE TOPOLOGY ─────────────────────────────────────────────────────────
 * The platform's API is the microservices tier: `svc-bff` is the public surface and the five
 * `svc-*` services sit behind it (decision recorded in `docs/qa/api/topology.md`). There
 * is no monolith service and no second BFF shape to choose between.
 *
 * ── WHY THE ORCHESTRATOR CREATES IT AND DOES NOT BUILD IT ───────────────────
 * The images already exist: locally they were produced by the compose `build-svc-*` services, in
 * a real deployment they come from a registry. Building again would be a second source of truth
 * for "what is the API". The orchestrator's job is to SCHEDULE the tags it is given.
 *
 * ── WHY SWARM SERVICES, RATHER THAN PLAIN CONTAINERS ────────────────────────
 * The cluster exists by this point, and `docker run` on a swarm node produces a container the
 * engine does not manage — no restart policy across nodes, no `service ls` visibility, no
 * placement. Scheduling services is what makes the API part of the cluster the operator just built.
 */
class ApiServiceProvisionerImpl {
    private readonly logger = new Logger('ApiServiceProvisioner')

    constructor(
        private readonly env: EnvService,
        private readonly docker: DockerEngineShape,
        private readonly tier: ServicesTierProvisioner['Service']
    ) {}

    /**
     * The BFF's swarm service name, from the catalog's naming rule.
     *
     * Derived the same way (`svc-<name>[-<prefix>]`) as the tier's own services, so
     * the backend this hands over to and the service the tier created cannot drift
     * — a mismatch points `api.<host>` at a name nothing answers on. `bff` is not an
     * `ApiServiceName` (it is the surface, not a contract namespace), which is why
     * `apiServiceName` takes a plain string.
     */
    private tierBffName(): string {
        return apiServiceName('bff', this.env.get('DEPLOYER_PREFIX'))
    }

    /** The BFF's port inside the platform network. */
    apiPort(): number {
        return this.env.get('SETUP_API_PORT')
    }

    /**
     * Schedule the tier and return the BFF's overlay address.
     *
     * Returns a description rather than just a URL so a caller debugging a 502 knows the
     * backend is a swarm service and which apps were converged.
     */
    async ensureTier(
        managedWeb: boolean | null = null,
        imageOverrides: TierImageOverrides = {},
        versionOverrides: TierVersionOverrides = {}
    ): Promise<ProvisionedTier> {
        return await this.scheduleTier(
            managedWeb,
            imageOverrides,
            versionOverrides
        )
    }

    /**
     * Put THIS container on the platform overlay under the catalog name.
     *
     * Idempotent and best effort. On a fresh install it runs before provisioning has
     * created the overlay (the attach is a no-op then, and provisioning does it); on a
     * restart after `setup_done` provisioning never runs again, so this is what keeps
     * the boot authority reachable by the name the BFF dials — without it every
     * BFF→orchestrator call is `getaddrinfo ENOTFOUND svc-orchestrator`.
     */
    async ensureSelfOnOverlay(): Promise<void> {
        await runPromiseUnwrapped(
            this.docker.networks
                .attachContainer(this.platformNetworkName(), hostname(), [
                    apiServiceName('orchestrator'),
                ])
                .pipe(Effect.catch(() => Effect.void))
        )
    }

    /**
     * Schedule the tier and return the BFF's DNS backend.
     *
     * IDEMPOTENT: existing services are converged, not recreated (`ServicesTierProvisioner`), so a
     * retried handover is not an outage.
     *
     * ── THE OVERLAY COMES FIRST ──────────────────────────────────────────────
     * A swarm service's name resolves only on a swarm-scoped network, so the
     * network must exist before any service is scheduled onto it.
     */
    private async scheduleTier(
        managedWeb: boolean | null,
        imageOverrides: TierImageOverrides,
        versionOverrides: TierVersionOverrides
    ): Promise<ProvisionedTier> {
        // An override for the BFF is a real answer for a single-service upgrade,
        // so it is honoured here too: refusing on an absent ambient tag while the
        // caller named one would be a false failure, not a safety check.
        const overriddenBff = imageOverrides.bff?.trim() ?? ''
        const bffImage =
            overriddenBff !== ''
                ? overriddenBff
                : this.env.get('DEPLOYER_BFF_IMAGE')
        if (bffImage === undefined || bffImage.length === 0) {
            throw new Error(
                'DEPLOYER_BFF_IMAGE (and the DEPLOYER_SVC_*_IMAGE tags) is required: the orchestrator schedules the microservices tier'
            )
        }

        const overlay = this.platformNetworkName()
        await runPromiseUnwrapped(
            this.docker.networks.ensureOverlay(this.overlayRequest(overlay))
        )

        // ── THE BOOT AUTHORITY JOINS THE OVERLAY IT JUST ENSURED ───────────
        // The tier below is scheduled as SWARM SERVICES, so `svc-bff` resolves
        // only on a swarm-scoped network — and this process is a compose
        // container on the bridge. Without this line it could not resolve the
        // API it had itself created:
        //
        //   WARN Upstream http://svc-bff:3005/setup/stream unreachable:
        //        getaddrinfo EAI_AGAIN svc-bff
        //
        // once every 7 seconds for the rest of the run, while the API was up and
        // healthy on the overlay: the wizard sat on "Connecting to the platform
        // API (attempt 13…)" forever and the handover never completed.
        //
        // Joining BEFORE the services exist is deliberate — the name starts
        // resolving the moment `svc-bff` is scheduled, so no extra wait is
        // needed, and the address the handover publishes is the address this
        // process dials. The network is created `attachable` for exactly this.
        await this.ensureSelfOnOverlay()

        const apps = await this.tier.ensureTier(
            managedWeb,
            imageOverrides,
            versionOverrides
        )

        const bff = apps.find((app) => app.name === this.tierBffName())
        if (bff === undefined) {
            throw new Error(
                'The microservices tier was scheduled without a BFF — refusing to hand over'
            )
        }
        this.logger.log(
            `Microservices tier ready (${String(apps.length)} apps) — handing over to ${bff.name}`
        )
        return this.backendFor(
            bff.name,
            bff.image,
            'microservices tier on the platform overlay',
            apps.map((app) => app.name)
        )
    }

    private backendFor(
        name: string,
        image: string,
        detail: string,
        services: readonly string[]
    ): ProvisionedTier {
        this.logger.log(`${detail} (${image})`)
        return {
            url: `http://${name}:${String(this.apiPort())}`,
            serviceName: name,
            services,
        }
    }

    /**
     * The network the API service joins — the platform OVERLAY, not the bridge.
     *
     * ── WHY THE OVERLAY AND NOT `deployer-platform` ──────────────────────────
     * A swarm service's name resolves ONLY on a swarm-scoped network. Attaching it
     * to the compose BRIDGE (`deployer-platform`) creates the service but leaves
     * its DNS name unroutable, so every forward from setup failed with
     *
     *   Upstream http://svc-bff:3005/setup/stream unreachable:
     *   getaddrinfo ENOTFOUND svc-bff
     *
     * — the trigger was never delivered, the API never provisioned, and the
     * handover stalled until it timed out.
     *
     * The overlay is the swarm-scoped counterpart of that bridge, and the same
     * network the API's own supervisors wire compose-managed containers into, so
     * setup and the scheduled API share ONE DNS namespace.
     *
     * Derived from the shared helpers rather than hardcoded: `platformNetworkName`
     * is the single source of truth for the base name, and
     * `platformOverlayForPrefix` applies the `-overlay` suffix and the tenant
     * prefix exactly as the API's runtime does — so the two cannot drift.
     */
    private overlayRequest(name: string): SwarmOverlayNetworkRequest {
        return {
            name,
            driver: 'overlay',
            attachable: true,
            ingress: false,
            enableIpv6: false,
            labels: { 'deployer.managed': 'true', 'deployer.platform': 'true' },
        }
    }

    private platformNetworkName(): string {
        return platformOverlayForPrefix(this.env.get('DEPLOYER_PREFIX'))
    }
}

/** The tag: what a module provides and a consumer asks for (`ApiServiceProvisioner["Service"]` is its type). */
export class ApiServiceProvisioner extends Context.Service<
    ApiServiceProvisioner,
    ApiServiceProvisionerImpl
>()('orchestrator/ApiServiceProvisioner') {
    static readonly live = ApiServiceProvisionerImpl
}
