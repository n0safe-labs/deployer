import type { ContainerLogSummary } from '../../../../network/doors/docker-engine/docker-engine'

/**
 * The pure rules behind an in-container probe.
 *
 * Everything that decides WHAT is probed and HOW the command is built lives
 * here, away from Docker and the mesh: a spec can prove the selector and the
 * command without a socket, and the service only orchestrates.
 */

const SERVICE_ID_LABEL = 'deployer.service_id'
const ENVIRONMENT_LABEL = 'deployer.environment'

/** A URL path the agent will put in a shell command: no traversal, no query, no fragment. */
const SAFE_PATH = /^\/[A-Za-z0-9._~\-/]*$/

/** Addresses that answer with credentials, not with a service. */
const REFUSED_HOSTS = new Set([
    'metadata.google.internal',
    'metadata',
    '169.254.169.254',
    'fd00:ec2::254',
])

export type ProbeContainerSelector = {
    readonly serviceId: string
    readonly environment?: string | undefined
}

/**
 * The container a probe targets: the platform service's own container, on this
 * engine. A preference for a running one is the same rule the log selector
 * applies; an environment narrows the match when the caller knows it.
 */
export function selectProbeContainer(
    containers: readonly ContainerLogSummary[],
    selector: ProbeContainerSelector
): ContainerLogSummary | null {
    const matches = containers.filter(
        (container) =>
            container.labels[SERVICE_ID_LABEL] === selector.serviceId &&
            (selector.environment === undefined ||
                container.labels[ENVIRONMENT_LABEL] === selector.environment)
    )
    return matches.find((container) => container.running) ?? matches[0] ?? null
}

/**
 * A container-local URL.
 *
 * Unlike the public monitor, loopback and RFC1918 are the point: the probe runs
 * inside the workload. The refused set is only the metadata endpoints, whose
 * answer is a credential rather than the service's health. Credentials in the
 * URL, a query, a fragment and traversal are refused for the same reason they
 * are refused on the public lane: the probe must not become a request builder.
 */
export function containerProbeUrlAllowed(url: URL): boolean {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    if (url.username !== '' || url.password !== '') return false
    if (url.search !== '' || url.hash !== '') return false
    if (url.hostname === '' || url.hostname.length > 253) return false
    if (REFUSED_HOSTS.has(url.hostname.toLowerCase())) return false
    for (const character of url.hostname) {
        const code = character.codePointAt(0) ?? 0
        if (code <= 0x1f || code === 0x7f || /\s/u.test(character)) {
            return false
        }
    }
    return SAFE_PATH.test(url.pathname === '' ? '/' : url.pathname)
}

/** Single-quote a value for `sh`, so a URL or text can never break out. */
export function shellQuote(value: string): string {
    return `'${value.replaceAll("'", `'\\''`)}'`
}

export type HttpProbeCommandInput = {
    readonly url: string
    readonly method: 'GET' | 'HEAD' | 'POST'
    readonly expectedStatus: number | null
    readonly expectedText: string | null
}

/**
 * The fixed HTTP probe command.
 *
 * A plain GET uses `wget --spider` when busybox has it; anything that needs an
 * exact status, a method or a body uses curl. The command prints one marker so
 * the agent can report the HTTP status without returning the body. A missing
 * tool exits 127, which is a probe failure, not a healthy service.
 */
export function buildHttpProbeCommand(input: HttpProbeCommandInput): string {
    const url = shellQuote(input.url)
    const statusCheck =
        input.expectedStatus === null
            ? `case "$code" in 2??) ;; *) exit 1;; esac`
            : `[ "$code" = ${shellQuote(String(input.expectedStatus))} ] || exit 1`
    const textCheck =
        input.expectedText === null
            ? ''
            : `grep -Fq ${shellQuote(input.expectedText)} /tmp/deployer-probe.body || exit 1`
    const plain =
        input.method === 'GET' &&
        input.expectedStatus === null &&
        input.expectedText === null
    if (plain) {
        return [
            'if command -v wget >/dev/null 2>&1; then',
            `  wget --no-verbose --tries=1 --spider ${url}`,
            'elif command -v curl >/dev/null 2>&1; then',
            `  code=$(curl -k -sS -o /dev/null -w '%{http_code}' ${url}) || exit 1`,
            `  printf 'DEPLOYER_PROBE_STATUS:%s\\n' "$code"`,
            `  ${statusCheck}`,
            'else',
            '  exit 127',
            'fi',
        ].join('\n')
    }
    const method = input.method === 'HEAD' ? '--head' : `-X ${input.method}`
    return [
        `code=$(curl -k -sS -o /tmp/deployer-probe.body -w '%{http_code}' ${method} ${url}) || exit 1`,
        `printf 'DEPLOYER_PROBE_STATUS:%s\\n' "$code"`,
        statusCheck,
        ...(textCheck === '' ? [] : [textCheck]),
    ].join('\n')
}

/** Docker's health status as the probe vocabulary. `none` is not an observation. */
export function probeStatusOfHealth(
    health: 'healthy' | 'unhealthy' | 'starting' | 'none'
): 'healthy' | 'unhealthy' | 'starting' | 'unknown' {
    return health === 'none' ? 'unknown' : health
}

/** The newest healthcheck's wall-clock duration, when Docker recorded both ends. */
export function healthLatencyMs(
    log: {
        readonly start: string | null
        readonly end: string | null
    } | null
): number | null {
    const startValue = log?.start
    const endValue = log?.end
    if (
        startValue === null ||
        startValue === undefined ||
        endValue === null ||
        endValue === undefined
    ) {
        return null
    }
    const start = Date.parse(startValue)
    const end = Date.parse(endValue)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
        return null
    }
    return Math.max(0, Math.round(end - start))
}

/**
 * Whether a command probe is the command the container already declares.
 *
 * The service socket is not a shell: a caller may re-run the healthcheck the
 * workload was deployed with, not inject a new one. This is the rule that keeps
 * `probe.exec` from becoming remote code execution once it is allowlisted.
 */
export function commandMatchesDeclaration(
    declared: string | null,
    requested: string
): boolean {
    return declared !== null && declared.trim() === requested.trim()
}

/** The HTTP status the command printed, or null when it printed none. */
export function parseHttpStatus(output: string): number | null {
    const matches = [...output.matchAll(/DEPLOYER_PROBE_STATUS:(\d{3})/gu)]
    const last = matches.at(-1)?.[1]
    if (last === undefined) return null
    const status = Number(last)
    return Number.isInteger(status) && status >= 100 && status <= 599
        ? status
        : null
}

/**
 * A safe sentence for a container probe.
 *
 * The command's output is never included: an exit code is enough to act on and
 * cannot carry a body, a token or a path from inside the workload.
 */
export function probeMessage(input: {
    readonly mode: 'health' | 'http' | 'command'
    readonly status: 'healthy' | 'unhealthy' | 'starting' | 'unknown'
    readonly exitCode: number | null
    readonly timedOut: boolean
    readonly httpStatus: number | null
}): string {
    if (input.timedOut) return 'probe timed out'
    if (input.mode === 'health') {
        switch (input.status) {
            case 'healthy':
                return 'docker healthcheck healthy'
            case 'unhealthy':
                return 'docker healthcheck unhealthy'
            case 'starting':
                return 'docker healthcheck starting'
            case 'unknown':
                return 'the container declares no healthcheck'
        }
    }
    if (input.httpStatus !== null) {
        return `status ${String(input.httpStatus)}`
    }
    if (input.exitCode === 0) return 'probe exited 0'
    return input.exitCode === null
        ? 'probe did not report an exit status'
        : `probe exited ${String(input.exitCode)}`
}
