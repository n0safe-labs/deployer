import { Logger } from '@nestjs/common'
import { Effect } from 'effect'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import { platformOverlayForPrefix } from '@deployer/docker'
import type { DockerEngineShape } from '@deployer/docker'
import {
    NODE_DOORS_SETTING_KEY,
    type DoorRescueRoute,
} from '@deployer/mesh-client'
import {
    makeTraefikSupervisor,
    PLATFORM_INGRESS_SUPERVISOR_ID,
    TRAEFIK_ACME_STORAGE_PATH,
    type AcmeDnsChallengeConfig,
    type TraefikSupervisor,
} from '@deployer/platform-supervisors'

import { EnvService } from '../../../../../config/env/env.module'
import { ClusterSettings } from '../../../mesh-node/cluster-settings/cluster-settings'
import { HostnameService } from '../../../platform-ingress/services/hostname/hostname.service'
import { buildNodeDoors } from '../../../platform-ingress/services/ingress-doors'
import {
    deriveIngressProviderToken,
    INGRESS_TOKEN_HEADER,
    requireIngressSecret,
    TRAEFIK_CONFIG_PATH,
} from '../../../platform-ingress/services/ingress-provider-token'
import {
    LANE_ENTRYPOINTS,
    TRAEFIK_ACME_RESOLVER,
} from '../../../platform-ingress/services/lane-traefik-config/lane-traefik-config'
import { buildAcmeResolverArgs } from '../../../platform-ingress/services/tls-policy/tls-policy'
import type { TlsSettingsServiceShape } from '../../../platform-ingress/services/tls-policy/tls-settings.service'
import { PlatformConfigService } from '../../../platform-ingress/services/platform-config.service'
import {
    PLATFORM_WEB_INTERNAL_PORT,
    platformApiServiceName,
    platformTraefikContainerName,
} from '../../../platform-ingress/services/platform-names'
import {
    buildSupervisor,
    type SupervisorEventBusFacade,
    type SupervisorRegistration,
} from '../../../supervision/index'

import type { EdgeProviderRegistryShape } from '../../../edge/edge-provider.registry'
import type { ManagedServicesShape } from '../../../managed-services'
import type { ClusterSettingsShape } from '../../../mesh-node/cluster-settings/cluster-settings'
import type { IngressLanesServiceShape } from '../../../platform-ingress/services/ingress-lanes/ingress-lanes.service'
import type { PlatformConfigServiceShape } from '../../../platform-ingress/services/platform-config.service'
import type { PlatformWebTargetServiceShape } from '../../../platform-ingress/services/platform-web-target/platform-web-target.service'

export { PLATFORM_INGRESS_SUPERVISOR_ID }

export type TraefikSupervisorDeps = {
    readonly engine: DockerEngineShape
    readonly hostnameService: HostnameService
    readonly env: EnvService
    readonly managed: ManagedServicesShape
    readonly lanes: IngressLanesServiceShape
    readonly settings: ClusterSettingsShape
    readonly webTarget: PlatformWebTargetServiceShape
    readonly platformConfig: PlatformConfigServiceShape
    readonly edges: EdgeProviderRegistryShape
    readonly bus: SupervisorEventBusFacade
    /** The node's platform secret, read synchronously (the supervisor's config callbacks cannot wait); null before it exists. */
    readonly platformSecret: () => string | null
    readonly tlsSettings?: Pick<TlsSettingsServiceShape, 'read'>
}

/**
 * The ingress supervisor. What it does (the global swarm service, its routes polled from the API, the
 * lanes, the inbound-edge plan, the node doors) is `@deployer/platform-supervisors`; this supplies the
 * engine, the environment, the hostnames, the lanes, the cluster settings and the edge registry. The
 * composition root decides WHETHER to register: a deployment-managed ingress is skipped there.
 */
export function makeTraefikRegistration(deps: TraefikSupervisorDeps): {
    readonly registration: SupervisorRegistration
    readonly traefik: TraefikSupervisor
} {
    const {
        engine,
        hostnameService,
        env,
        managed,
        lanes: lanesService,
        settings,
        webTarget,
        platformConfig,
        edges,
        bus,
        platformSecret,
        tlsSettings,
    } = deps
    const logger = new Logger('TraefikSupervisor')
    const prefix = () => env.get('DEPLOYER_PREFIX')
    const apiTarget = () => {
        const explicit = env.get('DEPLOYER_API_TARGET')?.trim()
        return explicit !== undefined && explicit !== ''
            ? explicit
            : platformApiServiceName(prefix())
    }

    /** The console hosts the local door serves directly when Traefik does not answer. */
    const rescueRoutes = async (target: string): Promise<DoorRescueRoute[]> => {
        const routes: DoorRescueRoute[] = [
            {
                host: hostnameService.apiHostname(),
                target,
                port: env.get('API_PORT'),
            },
        ]
        // The web target asks the managed-web flag: the platform config is the one collaborator it yields.
        const web = await runPromiseUnwrapped(
            webTarget
                .resolveWebTarget()
                .pipe(
                    Effect.provideService(PlatformConfigService, platformConfig)
                )
        )
        if (web !== null)
            routes.push({
                host: hostnameService.webHostname(),
                target: web,
                port: PLATFORM_WEB_INTERNAL_PORT,
            })
        return routes
    }

    /**
     * DNS-01 when the operator names a DNS provider (NET-030): wildcards and
     * multi-node `direct` stop depending on which node answers HTTP-01.
     * ponytail: credentials ride in the service env; move them to a Swarm secret
     * when the secret store exists (NET-077).
     */
    const acmeDns = (): AcmeDnsChallengeConfig | null => {
        const provider =
            process.env.DEPLOYER_TRAEFIK_ACME_DNS_PROVIDER?.trim().toLowerCase()
        if (provider === undefined || provider === '') return null
        if (provider !== 'cloudflare')
            throw new Error(
                `Unsupported ACME DNS provider '${provider}' (supported: cloudflare)`
            )
        const token = process.env.CF_DNS_API_TOKEN?.trim()
        if (token === undefined || token === '')
            throw new Error(
                'DEPLOYER_TRAEFIK_ACME_DNS_PROVIDER=cloudflare needs CF_DNS_API_TOKEN'
            )
        return { provider, env: { CF_DNS_API_TOKEN: token } }
    }

    const traefik = makeTraefikSupervisor({
        engine,
        logger,
        config: {
            prefix,
            serviceName: () => platformTraefikContainerName(prefix()),
            image: () => env.get('DEPLOYER_TRAEFIK_IMAGE'),
            apiTarget,
            apiPort: () => env.get('API_PORT'),
            configPath: TRAEFIK_CONFIG_PATH,
            apiHostname: () => hostnameService.apiHostname(),
            apiOrigin: () => hostnameService.apiOrigin(),
            webOrigin: () => hostnameService.webOrigin(),
            providerToken: () => ({
                header: INGRESS_TOKEN_HEADER,
                value: deriveIngressProviderToken(
                    requireIngressSecret(platformSecret())
                ),
            }),
            // The operator's contact is the admin they already configured; ACME
            // does not need a second address to maintain.
            acmeEmail: () => env.get('DEFAULT_ADMIN_EMAIL') ?? undefined,
            acmeDns,
            acmeArgs: () =>
                Effect.gen(function* () {
                    if (tlsSettings === undefined) return null
                    const view = yield* tlsSettings
                        .read()
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    if (view === null) return null
                    const built = buildAcmeResolverArgs({
                        settings: view.acme,
                        resolverName: TRAEFIK_ACME_RESOLVER,
                        storagePath: TRAEFIK_ACME_STORAGE_PATH,
                        dnsProviderType:
                            process.env.DEPLOYER_TRAEFIK_ACME_DNS_PROVIDER?.trim().toLowerCase() ||
                            null,
                    })
                    if (!built.ok) {
                        yield* Effect.logWarning(
                            `Persisted ACME settings not applied to Traefik: ${built.reason}`
                        )
                        return null
                    }
                    return built.args
                }),
            entrypoints: LANE_ENTRYPOINTS,
            acmeResolver: TRAEFIK_ACME_RESOLVER,
            externallyManaged: () => managed.isDeployment('traefik'),
            runtimeOverride: () => process.env.SUPERVISOR_RUNTIME,
            selfHostname: () => process.env.HOSTNAME,
            lanes: lanesService
                .getLanes()
                .pipe(Effect.provideService(ClusterSettings, settings)),
            edgePlan: (lanes) => edges.ingressPlan(lanes),
            publishNodeDoors: ({ lanes, traefikService }) =>
                Effect.gen(function* () {
                    const namePrefix = prefix()
                    const doors = buildNodeDoors({
                        lanes,
                        namePrefix:
                            namePrefix === ''
                                ? 'deployer'
                                : `deployer-${namePrefix}`,
                        network: platformOverlayForPrefix(namePrefix),
                        image: env.get('DEPLOYER_DOOR_IMAGE'),
                        traefikService,
                        rescue: yield* Effect.tryPromise(() =>
                            rescueRoutes(apiTarget())
                        ),
                    })
                    // NET-049: the doors plan is a compare-and-set write like any other cluster setting. Two API replicas
                    // can publish at once; the loser re-reads the revision and retries, because the plan is derived from
                    // this node's own Traefik service, not from operator input.
                    const writeDoors = Effect.gen(function* () {
                        const current = yield* settings.readEntry(
                            NODE_DOORS_SETTING_KEY
                        )
                        yield* settings.write(
                            NODE_DOORS_SETTING_KEY,
                            doors,
                            current?.revision ?? null
                        )
                    })
                    yield* writeDoors.pipe(
                        Effect.catchTag(
                            'ClusterSettingsConflict',
                            () => writeDoors
                        )
                    )
                }),
        },
    })
    const supervisor = buildSupervisor(traefik.spec, bus, 'TraefikSupervisor')
    return {
        traefik,
        registration: {
            supervisor,
            activate: traefik.reload.pipe(
                Effect.as({
                    background: traefik.background(
                        supervisor.ensureDesiredState
                    ),
                })
            ),
        },
    }
}
