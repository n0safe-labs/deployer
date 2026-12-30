import { existsSync, readFileSync, statfsSync } from 'node:fs'

/**
 * The setup preflight, as a PURE function over observed facts.
 *
 * Same rule as the boot preflight in `server/preflight`: collecting a fact and
 * judging it are separate. Each app supplies the probe (the engine, the node
 * row, the kernel); this decides pass/fail/fix once, so the orchestrator's
 * welcome screen and the BFF's `/setup/preflight` cannot disagree.
 *
 * The result shape mirrors `setupPreflightReportSchema` in
 * `@deployer/bff-contracts` structurally. It is declared here rather than
 * imported because `shared` is a leaf: it must not depend on the public
 * contract package, and a mirrored type cannot pull the contract graph into
 * every app that boots `shared`.
 *
 * A fact the process cannot observe is `skipped` WITH THE REASON. Reporting a
 * port check this container cannot perform as `ok` would be the false success
 * the preflight exists to prevent.
 */

export type SetupPreflightCheckId =
    'docker' | 'ports' | 'wireguard' | 'memory' | 'disk' | 'already-installed'

export type SetupPreflightCheck = {
    readonly id: SetupPreflightCheckId
    readonly label: string
    readonly outcome: 'ok' | 'failed' | 'skipped'
    readonly detail: string
    readonly fix?: string
    readonly required: boolean
}

export type SetupPreflightReport = {
    readonly ready: boolean
    checks: SetupPreflightCheck[]
    readonly checkedAt: Date
}

/** Ports the platform needs on the host. */
export const SETUP_REQUIRED_PORTS = [80, 443, 2377, 7946, 4789, 51820] as const

/** Docker Engine floor: swarm ingress + `publishMode: host` behaviour. */
export const SETUP_MIN_DOCKER_MAJOR = 24
export const SETUP_MIN_MEMORY_MB = 2_048
export const SETUP_MIN_DISK_GB = 10

/** Everything the checks may look at. Injected so the function stays pure. */
export type SetupPreflightProbe = {
    /** `ServerVersion` from the Docker daemon; `null` when it did not answer. */
    readonly dockerVersion: string | null
    /**
     * Whether THIS process is expected to reach the daemon.
     *
     * The setup host owns the socket; the BFF does not mount it in every profile.
     * So a null version with `false` is `skipped` ("the setup host checks this"),
     * while with `true` it is a FAILED daemon — the same fact, two honest
     * readings depending on who is asking.
     */
    readonly dockerObservable: boolean
    /**
     * Host ports another container already publishes, and which container.
     * `null` when the daemon did not answer — the check is then `skipped`
     * rather than `ok`, because an unread list is not evidence of free ports.
     */
    readonly publishedPorts:
        | readonly {
              readonly port: number
              readonly container: string
          }[]
        | null
    /** Whether the host kernel exposes the WireGuard module; `null` when unknowable. */
    readonly wireguardModule: boolean | null
    /** Host memory in MB; `null` when it could not be read. */
    readonly memoryTotalMb: number | null
    /** Free space on the node's data volume in GB; `null` when unreadable. */
    readonly diskFreeGb: number | null
    /** `node_config.setupState === 'setup_done'`; `null` when the row is unreadable. */
    readonly alreadyInstalled: boolean | null
    /** One clock read for the whole report. */
    readonly now: Date
}

const LABELS: Record<SetupPreflightCheckId, string> = {
    docker: 'Docker Engine ≥ 24',
    ports: 'Required ports',
    wireguard: 'WireGuard kernel module',
    memory: 'Memory',
    disk: 'Disk space',
    'already-installed': 'This node is not configured yet',
}

function check(
    id: SetupPreflightCheckId,
    outcome: SetupPreflightCheck['outcome'],
    detail: string,
    fix?: string
): SetupPreflightCheck {
    return {
        id,
        label: LABELS[id],
        outcome,
        detail,
        ...(fix === undefined ? {} : { fix }),
        required: true,
    }
}

function majorOf(version: string): number | null {
    const major = Number.parseInt(version.split('.')[0] ?? '', 10)
    return Number.isInteger(major) ? major : null
}

function dockerCheck(
    version: string | null,
    observable: boolean
): SetupPreflightCheck {
    if (version === null) {
        return observable
            ? check(
                  'docker',
                  'failed',
                  'the Docker daemon did not answer',
                  'Start Docker and make the socket readable by the install user, then re-run the installer.'
              )
            : check(
                  'docker',
                  'skipped',
                  'this process has no Docker socket',
                  'The setup host reports the engine version; open its preflight for the authoritative row.'
              )
    }
    const major = majorOf(version)
    if (major === null) {
        return check(
            'docker',
            'failed',
            `unrecognised Docker version "${version}"`,
            `Upgrade Docker Engine to ${String(SETUP_MIN_DOCKER_MAJOR)} or newer.`
        )
    }
    if (major < SETUP_MIN_DOCKER_MAJOR) {
        return check(
            'docker',
            'failed',
            `Docker Engine ${version} is older than ${String(SETUP_MIN_DOCKER_MAJOR)}`,
            `Upgrade Docker Engine to ${String(SETUP_MIN_DOCKER_MAJOR)} or newer.`
        )
    }
    return check('docker', 'ok', `Docker Engine ${version}`)
}

function portsCheck(
    published: SetupPreflightProbe['publishedPorts']
): SetupPreflightCheck {
    if (published === null) {
        return check(
            'ports',
            'skipped',
            'the Docker daemon did not list published ports',
            `Confirm ${SETUP_REQUIRED_PORTS.join(', ')} are free with \`ss -ltnup\` before installing.`
        )
    }
    const conflicts = published.filter((entry) =>
        (SETUP_REQUIRED_PORTS as readonly number[]).includes(entry.port)
    )
    if (conflicts.length === 0) {
        return check(
            'ports',
            'ok',
            `${SETUP_REQUIRED_PORTS.join(', ')} are not published by another container`
        )
    }
    const names = [
        ...new Set(
            conflicts.map(
                (entry) => `:${String(entry.port)} (${entry.container})`
            )
        ),
    ]
    return check(
        'ports',
        'failed',
        `already published: ${names.join(', ')}`,
        `Stop the container holding the port (docker stop ${conflicts[0]?.container ?? '<name>'}) or free it before installing.`
    )
}

function wireguardCheck(available: boolean | null): SetupPreflightCheck {
    if (available === null) {
        return check(
            'wireguard',
            'skipped',
            'the kernel module list is not readable from this process',
            'Load it with `modprobe wireguard`, or confirm with `lsmod | grep wireguard`.'
        )
    }
    return available
        ? check('wireguard', 'ok', 'kernel module loaded')
        : check(
              'wireguard',
              'failed',
              'the kernel does not expose the WireGuard module',
              'Load it with `modprobe wireguard` (install wireguard-tools if the module is missing).'
          )
}

function memoryCheck(totalMb: number | null): SetupPreflightCheck {
    if (totalMb === null) {
        return check(
            'memory',
            'skipped',
            'memory size is not readable from this process',
            `Confirm at least ${String(SETUP_MIN_MEMORY_MB)} MB with \`free -m\` before installing.`
        )
    }
    return totalMb >= SETUP_MIN_MEMORY_MB
        ? check('memory', 'ok', `${String(totalMb)} MB`)
        : check(
              'memory',
              'failed',
              `${String(totalMb)} MB is below the ${String(SETUP_MIN_MEMORY_MB)} MB minimum`,
              `Add memory or a swap file until at least ${String(SETUP_MIN_MEMORY_MB)} MB is available.`
          )
}

function diskCheck(freeGb: number | null): SetupPreflightCheck {
    if (freeGb === null) {
        return check(
            'disk',
            'skipped',
            'free space is not readable from this process',
            `Confirm at least ${String(SETUP_MIN_DISK_GB)} GB free with \`df -h\` before installing.`
        )
    }
    return freeGb >= SETUP_MIN_DISK_GB
        ? check('disk', 'ok', `${String(freeGb)} GB free`)
        : check(
              'disk',
              'failed',
              `${String(freeGb)} GB free is below the ${String(SETUP_MIN_DISK_GB)} GB minimum`,
              `Free at least ${String(SETUP_MIN_DISK_GB)} GB on the node's data volume.`
          )
}

function installedCheck(alreadyInstalled: boolean | null): SetupPreflightCheck {
    if (alreadyInstalled === null) {
        return check(
            'already-installed',
            'skipped',
            "this node's setup record could not be read",
            "Check `node_config` on the node's data volume before continuing; a configured node must not be set up again."
        )
    }
    return alreadyInstalled
        ? check(
              'already-installed',
              'failed',
              'setup is already complete on this node',
              'Open the dashboard. Resetting the node from the host is the only way to run setup again.'
          )
        : check('already-installed', 'ok', 'no completed install found')
}

const COMPOSE_PROJECT_LABEL = 'com.docker.compose.project'

/**
 * The ownership marker every platform-created container carries: the bootstrap
 * ingress, the supervised database and Redis, the node agent, and each swarm
 * service the wiring creates.
 *
 * It matters here because the bootstrap ingress is created through the Docker
 * API, NOT by compose, so it has no compose-project label — and it publishes the
 * very port the check looks for. Measured on a first prod install: the wizard
 * reported `Required ports — already published: :80 (deployer-traefik)` and
 * refused to install, naming the ingress the orchestrator had started seconds
 * earlier to serve the wizard. The install could never start: the check demanded
 * the port its own ingress was holding.
 *
 * Known blind spot, accepted: a SECOND deployer install on the same host would
 * also be excluded and would instead fail at `bind: address already in use`.
 */
const MANAGED_LABEL = 'deployer.managed'

/**
 * The compose project of the container this process runs in, or `undefined` when
 * it cannot be told (not in a container, an id that matches nothing or more than
 * one container, a container started outside compose). Unknown means "exclude
 * nothing": a port is only ever forgiven on positive evidence.
 */
function ownComposeProject(
    containers:
        | readonly {
              readonly Id?: string | undefined
              readonly Labels?: Readonly<Record<string, string>> | undefined
          }[]
        | null,
    selfContainerId: string | undefined
): string | undefined {
    if (containers === null || selfContainerId === undefined) return undefined
    if (selfContainerId.length < 12) return undefined
    const matches = containers.filter((container) =>
        container.Id?.startsWith(selfContainerId)
    )
    if (matches.length !== 1) return undefined
    return matches[0]?.Labels?.[COMPOSE_PROJECT_LABEL]
}

/**
 * Assemble a probe from what a caller collected, normalising the Docker shapes.
 *
 * The container list is accepted structurally (`Ports`/`Names` as dockerode
 * returns them) so both the BFF and the orchestrator pass the engine's answer
 * through without a second mapping.
 */
export function setupPreflightProbeFrom(input: {
    readonly dockerVersion: string | null
    readonly dockerObservable: boolean
    readonly containers:
        | readonly {
              readonly Id?: string | undefined
              readonly Labels?: Readonly<Record<string, string>> | undefined
              readonly Names?: readonly string[] | undefined
              readonly Ports?:
                  | readonly {
                        readonly PublicPort?: number | undefined
                        readonly Type?: string | undefined
                    }[]
                  | undefined
          }[]
        | null
    readonly alreadyInstalled: boolean | null
    readonly dataPath: string
    readonly now: Date
    /**
     * The id (or its 12-char prefix: a container's hostname) of the process
     * running this probe, when it runs inside a container. It lets the probe
     * recognise the containers of ITS OWN compose project and not report them
     * as strangers holding a port.
     */
    readonly selfContainerId?: string | undefined
    /** Host kernel fact when the caller already knows it; unset reads `/sys/module/wireguard`. */
    readonly wireguardModule?: boolean | null | undefined
}): SetupPreflightProbe {
    const ownProject = ownComposeProject(
        input.containers,
        input.selfContainerId
    )
    const publishedPorts =
        input.containers === null
            ? null
            : input.containers.flatMap((container) => {
                  // The platform's own stack (its ingress, its database) is not
                  // a conflict: setup is reached THROUGH it, and the installer
                  // takes it over rather than competing with it.
                  if (
                      ownProject !== undefined &&
                      container.Labels?.[COMPOSE_PROJECT_LABEL] === ownProject
                  ) {
                      return []
                  }
                  // Same forgiveness for what the platform creates OUTSIDE
                  // compose — the bootstrap ingress above all. See MANAGED_LABEL.
                  if (container.Labels?.[MANAGED_LABEL] === 'true') {
                      return []
                  }
                  const name = (container.Names?.[0] ?? 'unknown').replace(
                      /^\//,
                      ''
                  )
                  return (container.Ports ?? []).flatMap((entry) =>
                      entry.PublicPort === undefined
                          ? []
                          : [{ port: entry.PublicPort, container: name }]
                  )
              })

    return {
        dockerVersion: input.dockerVersion,
        dockerObservable: input.dockerObservable,
        publishedPorts,
        alreadyInstalled: input.alreadyInstalled,
        now: input.now,
        ...readSetupHostFacts(input.dataPath),
        ...(input.wireguardModule === undefined
            ? {}
            : { wireguardModule: input.wireguardModule }),
    }
}

/** Judge the observed facts. Order is stable so the screen never reflows. */
export function runSetupPreflight(
    probe: SetupPreflightProbe
): SetupPreflightReport {
    const checks: SetupPreflightCheck[] = [
        dockerCheck(probe.dockerVersion, probe.dockerObservable),
        portsCheck(probe.publishedPorts),
        wireguardCheck(probe.wireguardModule),
        memoryCheck(probe.memoryTotalMb),
        diskCheck(probe.diskFreeGb),
        installedCheck(probe.alreadyInstalled),
    ]

    return {
        ready: checks.every(
            (entry) => !entry.required || entry.outcome !== 'failed'
        ),
        checks,
        checkedAt: probe.now,
    }
}

/**
 * Read the host facts this process can observe without lying.
 *
 * `dataPath` is the node's data volume (a host-backed volume in the deployment),
 * because the space that matters is where the database and images will live —
 * not the container's overlay. Every read returns `null` on failure so the
 * caller gets `skipped` rather than a fabricated pass.
 */
export function readSetupHostFacts(dataPath: string): {
    readonly wireguardModule: boolean | null
    readonly memoryTotalMb: number | null
    readonly diskFreeGb: number | null
} {
    return {
        wireguardModule: wireguardModulePresent(),
        memoryTotalMb: memoryTotalMb(),
        diskFreeGb: diskFreeGb(dataPath),
    }
}

function wireguardModulePresent(): boolean | null {
    try {
        // Containers share the host kernel's sysfs, so this answers for the HOST.
        if (!existsSync('/sys/module')) return null
        return existsSync('/sys/module/wireguard')
    } catch {
        return null
    }
}

function memoryTotalMb(): number | null {
    try {
        const match = /^MemTotal:\s+(\d+)\s+kB$/m.exec(
            readFileSync('/proc/meminfo', 'utf8')
        )
        if (match === null) return null
        const kb = Number.parseInt(match[1] ?? '', 10)
        return Number.isInteger(kb) ? Math.floor(kb / 1024) : null
    } catch {
        return null
    }
}

function diskFreeGb(path: string): number | null {
    try {
        const stats = statfsSync(path)
        const bytes = stats.bsize * stats.bavail
        return Math.floor(bytes / 1024 ** 3)
    } catch {
        return null
    }
}
