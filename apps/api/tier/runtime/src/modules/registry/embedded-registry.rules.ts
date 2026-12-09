import { createHash } from 'node:crypto'

import z from 'zod/v4'

import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'
import {
    platformNetworkName,
    platformOverlayNetworkName,
} from '@deployer/docker'

/**
 * FEAT-043 — immutable facts and pure builders for the embedded OCI registry.
 *
 * The service, the spec and the daemon-trust policy are separate on purpose: the spec is data a
 * test can diff, the trust policy is a pure function of `docker info`, and the service only wires
 * them to the engine.
 *
 * ── THE ROUTE ───────────────────────────────────────────────────────────────
 * The registry is a single replicated Swarm task publishing container port 5000 as an INGRESS
 * port. Docker therefore listens on `<node>:5000` on EVERY swarm node and load-balances to the
 * one task. An image reference uses `127.0.0.1:5000`: the pulling daemon resolves that on its own
 * node, where the ingress listener exists, so the same reference works on every node without
 * knowing where the task landed. The registry is also attached to the platform overlay under
 * `deployer-registry` so the API can probe it over the mesh; that alias is NOT a valid daemon
 * pull address (the host daemon does not resolve swarm DNS), which is why `pullUrl` exists.
 *
 * ── THE DAEMON PREREQUISITE ─────────────────────────────────────────────────
 * Docker's default insecure registries include `127.0.0.0/8`, so the loopback pull host normally
 * needs no configuration. A daemon whose operator removed that default must list it (or the exact
 * host) in `insecure-registries`; the platform detects it and reports it, and never edits
 * `/etc/docker/daemon.json` on the host.
 *
 * ── THE VOLUME IS NODE-LOCAL ────────────────────────────────────────────────
 * The volume uses Docker's local driver, so the registry is a cache on the node where its task
 * runs: a reschedule to another node starts with an empty store and images must be pushed again.
 * That is acceptable for an OPTIONAL distribution cache; a replicated registry needs a shared
 * storage driver, which this platform does not assume.
 */

export const EMBEDDED_REGISTRY_SERVICE_BASE_NAME = 'deployer-registry'
/** The mesh alias the API and mesh consumers resolve. */
export const EMBEDDED_REGISTRY_ALIAS = 'deployer-registry'
export const EMBEDDED_REGISTRY_IMAGE_DEFAULT = 'registry:2'
export const EMBEDDED_REGISTRY_INTERNAL_PORT = 5000
/** Published as ingress on every node; the daemon pull host is `127.0.0.1:<this>`. */
export const EMBEDDED_REGISTRY_PUBLISHED_PORT = 5000
export const EMBEDDED_REGISTRY_VOLUME_NAME = 'deployer_registry_data'
export const EMBEDDED_REGISTRY_STORAGE_PATH = '/var/lib/registry'
export const EMBEDDED_REGISTRY_HTPASSWD_TARGET = 'htpasswd'
export const EMBEDDED_REGISTRY_HTPASSWD_PATH = `/run/secrets/${EMBEDDED_REGISTRY_HTPASSWD_TARGET}`
export const EMBEDDED_REGISTRY_DEFAULT_USERNAME = 'deployer'
/** The name the sealed `registries` row is created under. */
export const EMBEDDED_REGISTRY_ROW_NAME = 'Embedded registry'
/** Prefix of the derived Swarm secrets; the suffix is a hash of the credential generation. */
export const EMBEDDED_REGISTRY_SECRET_PREFIX = 'deployer_registry_htpasswd_'

const LABEL_MANAGED = 'deployer.managed'
const LABEL_ROLE = 'deployer.platform.role'
const LABEL_ROLE_VALUE = 'embedded-registry'

/** The prefixed service name; the alias stays unprefixed so persisted addresses keep working. */
export function embeddedRegistryServiceName(prefix?: string | null): string {
    return prefix === undefined || prefix === null || prefix === ''
        ? EMBEDDED_REGISTRY_SERVICE_BASE_NAME
        : `${EMBEDDED_REGISTRY_SERVICE_BASE_NAME}-${prefix}`
}

/** The image host a Docker daemon puts in a reference: node-loopback, published by ingress. */
export function embeddedRegistryPullHost(
    port: number = EMBEDDED_REGISTRY_PUBLISHED_PORT
): string {
    return `127.0.0.1:${String(port)}`
}

/** The mesh host the API probes and mesh consumers address. */
export function embeddedRegistryMeshHost(
    port: number = EMBEDDED_REGISTRY_INTERNAL_PORT
): string {
    return `${EMBEDDED_REGISTRY_ALIAS}:${String(port)}`
}

/** The platform overlay the registry joins. */
export function embeddedRegistryNetworkName(prefix?: string | null): string {
    return platformOverlayNetworkName(platformNetworkName(prefix))
}

/**
 * The Swarm secret name for one credential generation.
 *
 * Swarm secrets are immutable, so a rotation must create a new one. A truncated SHA-256 of the
 * credential makes the name stable for the same generation (re-enabling is idempotent) without
 * putting the password in the engine's object list.
 */
export function embeddedRegistryHtpasswdSecretName(
    username: string,
    password: string
): string {
    const digest = createHash('sha256')
        .update(`${username}\u0000${password}`)
        .digest('hex')
        .slice(0, 16)
    return `${EMBEDDED_REGISTRY_SECRET_PREFIX}${digest}`
}

/** The desired Swarm service. It carries the secret NAME only; the password never enters the spec. */
export function buildEmbeddedRegistrySpec(input: {
    readonly serviceName: string
    readonly image: string
    readonly volumeName: string
    readonly network: string
    readonly htpasswdSecretName: string
    readonly publishedPort?: number
}): SwarmServiceSpecInput {
    const publishedPort =
        input.publishedPort ?? EMBEDDED_REGISTRY_PUBLISHED_PORT
    return {
        name: input.serviceName,
        image: input.image,
        mode: 'replicated',
        replicas: 1,
        env: [
            `REGISTRY_HTTP_ADDR=0.0.0.0:${String(EMBEDDED_REGISTRY_INTERNAL_PORT)}`,
            `REGISTRY_STORAGE_FILESYSTEM_ROOTDIRECTORY=${EMBEDDED_REGISTRY_STORAGE_PATH}`,
            // The registry API needs this flag for the runtime's blob GC to
            // delete manifests and blobs; the sweep decides what is safe.
            'REGISTRY_STORAGE_DELETE_ENABLED=true',
            'REGISTRY_AUTH=htpasswd',
            'REGISTRY_AUTH_HTPASSWD_REALM=Deployer embedded registry',
            `REGISTRY_AUTH_HTPASSWD_PATH=${EMBEDDED_REGISTRY_HTPASSWD_PATH}`,
        ],
        command: [],
        args: [],
        labels: {
            [LABEL_MANAGED]: 'true',
            [LABEL_ROLE]: LABEL_ROLE_VALUE,
        },
        containerLabels: {},
        mounts: [
            {
                type: 'volume',
                source: input.volumeName,
                target: EMBEDDED_REGISTRY_STORAGE_PATH,
                readOnly: false,
            },
        ],
        // The htpasswd FILE is a secret, not a config: a config is readable in plain text by every
        // manager, while the mounted secret is only materialised into the task it is granted to.
        secrets: [
            {
                source: input.htpasswdSecretName,
                target: EMBEDDED_REGISTRY_HTPASSWD_TARGET,
                mode: 0o400,
            },
        ],
        placementPreferences: [],
        placementConstraints: [],
        resourcesLimits: {},
        resourcesReservations: {},
        networks: [
            {
                target: input.network,
                // The service name is its own alias; when unprefixed it already IS the platform
                // alias, so the set is deduplicated rather than sent twice.
                aliases: [
                    ...new Set([input.serviceName, EMBEDDED_REGISTRY_ALIAS]),
                ],
            },
        ],
        restartPolicy: {
            condition: 'any',
            delayMs: 5_000,
            // Unlimited: a registry that exits is a transient failure, not a finished job.
            maxAttempts: 0,
        },
        healthcheck: {
            // `/v2/` answers 200 with a valid credential and 401 without one, so a healthy
            // authenticated registry still makes busybox wget exit 1. Treat that one server
            // response as healthy and every other failure (DNS, connection, timeout) as unhealthy.
            test: [
                'CMD-SHELL',
                `wget -q -O /dev/null http://127.0.0.1:${String(EMBEDDED_REGISTRY_INTERNAL_PORT)}/v2/ || [ $? -eq 1 ]`,
            ],
            intervalMs: 10_000,
            timeoutMs: 3_000,
            retries: 5,
            startPeriodMs: 10_000,
        },
        // The filesystem driver owns an exclusive volume: start-first would let two tasks write the
        // same blob store, so a replacement stops the old task first.
        updateConfig: {
            parallelism: 1,
            delayMs: 0,
            order: 'stop-first',
            failureAction: 'rollback',
        },
        stopGracePeriodSeconds: 30,
        endpointPorts: [
            {
                targetPort: EMBEDDED_REGISTRY_INTERNAL_PORT,
                publishedPort,
                protocol: 'tcp',
                // Ingress is the route that makes the SAME loopback address work on every node.
                publishMode: 'ingress',
            },
        ],
        // One task addressed by DNS on the overlay: a VIP would add a hop to the same task.
        endpointMode: 'dnsrr',
    }
}

const registryConfigSchema = z.object({
    IndexConfigs: z
        .record(
            z.string(),
            z.object({ Secure: z.boolean().optional() }).loose()
        )
        .optional(),
    InsecureRegistryCIDRs: z.array(z.string()).optional(),
})

export type RegistryDaemonTrust = {
    readonly trusted: boolean | null
    readonly host: string
    readonly reason: string | null
}

/**
 * Does this daemon accept plain HTTP to `host`?
 *
 * `docker info` reports `RegistryConfig.IndexConfigs[host].Secure` for a registry an operator
 * named explicitly, and `InsecureRegistryCIDRs` for the default/added ranges. An explicit
 * `Secure: false` wins over a CIDR miss; an explicit `Secure: true` is a REFUSAL (the daemon
 * expects TLS where the embedded registry serves HTTP). A daemon that does not report the
 * section is `null` — unknown, never assumed trusted.
 */
export function evaluateRegistryDaemonTrust(
    engineInfo: unknown,
    host: string
): RegistryDaemonTrust {
    const config = registryConfigOf(engineInfo)
    if (config === null) {
        return {
            trusted: null,
            host,
            reason: `The Docker daemon did not report its registry configuration, so the platform cannot confirm that ${host} is trusted. Add 127.0.0.0/8 (or ${host}) to the daemon's insecure-registries on every node before pulling from it.`,
        }
    }
    const index = config.IndexConfigs?.[host]
    if (index?.Secure === false) return { trusted: true, host, reason: null }
    if (index?.Secure === true) {
        return {
            trusted: false,
            host,
            reason: `${host} is configured as a secure registry on this daemon, but the embedded registry serves plain HTTP. Remove the secure entry or configure the daemon to treat ${host} as insecure; the platform does not modify host daemon configuration.`,
        }
    }
    if (
        (config.InsecureRegistryCIDRs ?? []).some((cidr) =>
            ipv4InCidr('127.0.0.1', cidr)
        )
    ) {
        return { trusted: true, host, reason: null }
    }
    return {
        trusted: false,
        host,
        reason: `${host} is not an insecure registry on this Docker daemon. Add 127.0.0.0/8 (or ${host}) to the daemon's "insecure-registries" and restart it; every node that runs tasks must trust it. The platform does not modify host daemon configuration.`,
    }
}

function registryConfigOf(
    engineInfo: unknown
): z.output<typeof registryConfigSchema> | null {
    if (typeof engineInfo !== 'object' || engineInfo === null) return null
    const raw = (engineInfo as { RegistryConfig?: unknown }).RegistryConfig
    if (typeof raw !== 'object' || raw === null) return null
    const parsed = registryConfigSchema.safeParse(raw)
    return parsed.success ? parsed.data : null
}

/**
 * True when `ip` is inside the IPv4 `cidr`.
 *
 * Deliberately IPv4-only: the daemon's insecure-registry list is expressed for the Docker host's
 * IPv4 loopback here, and a malformed or IPv6 entry is not a match (the caller then reports the
 * remediation instead of pretending the host is trusted).
 */
export function ipv4InCidr(ip: string, cidr: string): boolean {
    const [network, bitsRaw, ...rest] = cidr.trim().split('/')
    if (network === undefined || rest.length > 0) return false
    const address = ipv4ToNumber(ip)
    const base = ipv4ToNumber(network)
    if (address === null || base === null) return false
    const bits = bitsRaw === undefined ? 32 : Number(bitsRaw)
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false
    if (bits === 0) return true
    const mask = (0xffffffff << (32 - bits)) >>> 0
    return (address & mask) === (base & mask)
}

function ipv4ToNumber(value: string): number | null {
    const parts = value.split('.')
    if (parts.length !== 4) return null
    let result = 0
    for (const part of parts) {
        if (!/^\d{1,3}$/.test(part)) return null
        const octet = Number(part)
        if (octet < 0 || octet > 255) return null
        result = (result << 8) | octet
    }
    return result >>> 0
}
