import {
    detectPorts,
    guessProtocol,
    knownImage,
    portName,
} from '../detect-match/detect'
import { parseYaml, type YamlValue } from '../detect-match/miniyaml'

import type { Exposure, Primitive, PortProtocol } from '../core/types'
import type { DetectedComposeService } from '../../source/models/detect'
import type { HealthProbe, RunnerVolume } from '../../source/models/runner'

/**
 * Reading a docker-compose file and turning it into platform services.
 *
 * A compose file is already a small topology: services, the ports they publish, who depends on
 * whom, which volumes they keep. Importing it should not make you retype that, and it should not
 * force "one compose file = one service" either. `planSplit` offers both shapes:
 *
 *  - SPLIT: every compose service becomes its own platform service (own replicas, own routes,
 *    own deploys). The default, because it is how teams actually operate a stack.
 *  - GROUP: several compose services become COMPONENTS of one composite service (a web app, its
 *    worker and its cache deployed and named together).
 *  - A compose service that itself runs several things (several ports, a Procfile-style command
 *    list) can be split further into components with `splitComponents`.
 *
 * For every port the plan says how far to expose it and why. Nothing here touches a server: the
 * result is a plan the wizard shows, the operator edits, and only then applies.
 *
 * Compose variables are resolved before anything is read: `${VAR}` takes the variable from the
 * supplied environment (a `.env` file and the caller's values), `${VAR:-default}` falls back to
 * its default, `$$` is a literal dollar, and a variable nothing supplies becomes a typed
 * `ComposeInterpolationIssue` instead of an empty string nobody notices.
 */

export interface ComposeVolume {
    /** The named volume or host path on the left of `:`. Empty for an anonymous volume. */
    source: string
    target: string
    /** A named volume the platform keeps, rather than a host path bound into the container. */
    named: boolean
    /** Mounted read-only (`:ro`). */
    readOnly: boolean
    type: 'volume' | 'bind' | 'tmpfs' | 'anonymous'
}

export interface ComposeHealthcheck {
    /** The test command, as written (`CMD-SHELL curl -f …`, `pg_isready`, …). */
    test: string | null
    /** Timings, in whole seconds. Null means the compose default. */
    intervalSeconds: number | null
    timeoutSeconds: number | null
    retries: number | null
    startPeriodSeconds: number | null
    /** `healthcheck.disable: true`: the service declares no health check on purpose. */
    disabled: boolean
}

export interface ComposeService {
    name: string
    image: string | null
    build: string | null
    /** The Dockerfile the compose file names for the build, relative to the build context. */
    dockerfile: string | null
    command: string | null
    ports: {
        container: number
        published: number | null
        protocol: PortProtocol
    }[]
    expose: number[]
    dependsOn: string[]
    environment: Record<string, string>
    volumes: ComposeVolume[]
    replicas: number | null
    healthcheck: string | null
    /** The same health check, typed: timings and the disable flag compose allows. */
    healthcheckConfig: ComposeHealthcheck | null
    labels: Record<string, string>
    profiles: string[]
    restart: string | null
}

/**
 * One variable the file asks for that neither the caller's environment nor a default supplies.
 * The importer keeps the literal out of the created value (an unresolved `${DATABASE_URL}` is not
 * a URL) and shows this instead, with the exact place the file mentions it.
 */
export interface ComposeInterpolationIssue {
    code: 'unresolved-variable'
    /** The variable name, without the `${…}` wrapper. */
    variable: string
    /** The expression as written. */
    expression: string
    /** Dotted path inside the file: `services.web.environment.DATABASE_URL`. */
    path: string
    /** `required` means the file uses `${VAR:?…}` and cannot start without it. */
    reason: 'not-set' | 'required' | 'malformed'
    message: string
}

export interface ParsedCompose {
    services: ComposeService[]
    namedVolumes: string[]
    networks: string[]
    errors: string[]
    /** Variables the file interpolates but nothing supplies, in the order they appear. */
    unresolved: ComposeInterpolationIssue[]
}

export interface ComposeParseOptions {
    /**
     * Values `${VAR}` reads. The caller builds it from the shell values it holds and the
     * parsed `.env` file; a key present here wins over the `.env` file.
     */
    environment?: Readonly<Record<string, string>>
}

export interface DotEnvResult {
    values: Record<string, string>
    /** Lines that are not `KEY=value`, with their line number. */
    problems: string[]
    /** Variables a `.env` value interpolates that nothing earlier in the file supplies. */
    unresolved: ComposeInterpolationIssue[]
}

function asRecord(value: YamlValue | undefined): Record<string, YamlValue> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value
        : {}
}

function asList(value: YamlValue | undefined): YamlValue[] {
    return Array.isArray(value) ? value : []
}

function asText(value: YamlValue | undefined): string | null {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value)
    return null
}

// ── interpolation ────────────────────────────────────────────────────────────

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const VARIABLE_EXPRESSION = /^([A-Za-z_][A-Za-z0-9_]*)(:?[-+?])?([\s\S]*)$/

/**
 * Read one `${…}` body, including nested defaults (`${A:-${B}}`). `start` is the index of `{`;
 * the returned `end` is the index of its matching `}`.
 */
function bracedBody(
    text: string,
    start: number
): { body: string; end: number } | null {
    let depth = 0
    for (let index = start; index < text.length; index += 1) {
        const char = text[index]
        if (char === '{' && text[index - 1] === '$') depth += 1
        else if (char === '}') {
            depth -= 1
            if (depth === 0)
                return { body: text.slice(start + 1, index), end: index }
        }
    }
    return null
}

function unresolved(
    issues: ComposeInterpolationIssue[],
    input: {
        variable: string
        expression: string
        path: string
        reason: ComposeInterpolationIssue['reason']
        message: string
    }
): void {
    if (
        issues.some(
            (issue) =>
                issue.path === input.path &&
                issue.expression === input.expression
        )
    )
        return
    issues.push({ code: 'unresolved-variable', ...input })
}

/**
 * Resolve compose's variable grammar in one string.
 *
 * Supported: `$VAR`, `${VAR}`, `${VAR:-default}`, `${VAR-default}`, `${VAR:?message}`,
 * `${VAR?message}`, `${VAR:+alternative}`, `${VAR+alternative}`, nesting in defaults, and `$$`
 * for a literal dollar. A variable nothing supplies becomes an issue and resolves to the empty
 * string, which is what `docker compose` does when it does not fail the file.
 */
export function interpolateComposeText(
    text: string,
    environment: Readonly<Record<string, string>>,
    path = '',
    issues: ComposeInterpolationIssue[] = []
): string {
    let out = ''
    for (let index = 0; index < text.length; index += 1) {
        const char = text.charAt(index)
        if (char !== '$') {
            out += char
            continue
        }
        const next = text.charAt(index + 1)
        if (next === '$') {
            out += '$'
            index += 1
            continue
        }
        if (next === '{') {
            const braced = bracedBody(text, index + 1)
            if (braced === null) {
                unresolved(issues, {
                    variable: text.slice(index + 2),
                    expression: text.slice(index),
                    path,
                    reason: 'malformed',
                    message: `${path === '' ? 'The file' : path} has an unclosed \${…}: "${text.slice(index)}".`,
                })
                out += text.slice(index)
                break
            }
            const expression = text.slice(index, braced.end + 1)
            out += resolveExpression(
                braced.body,
                expression,
                environment,
                path,
                issues
            )
            index = braced.end
            continue
        }
        const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(index + 1))
        if (match === null) {
            out += char
            continue
        }
        const variable = match[0]
        const expression = `$${variable}`
        const value = environment[variable]
        if (value === undefined)
            unresolved(issues, {
                variable,
                expression,
                path,
                reason: 'not-set',
                message: `${path === '' ? 'The file' : path} uses ${expression}, which the environment does not set.`,
            })
        out += value ?? ''
        index += variable.length
    }
    return out
}

function resolveExpression(
    body: string,
    expression: string,
    environment: Readonly<Record<string, string>>,
    path: string,
    issues: ComposeInterpolationIssue[]
): string {
    const match = VARIABLE_EXPRESSION.exec(body)
    if (match === null) {
        unresolved(issues, {
            variable: body,
            expression,
            path,
            reason: 'malformed',
            message: `${path === '' ? 'The file' : path} has an invalid variable expression ${expression}.`,
        })
        return expression
    }
    const variable = match[1] ?? ''
    const operator = match[2] ?? ''
    const argument = match[3] ?? ''
    const value = environment[variable] ?? ''
    const has = Object.hasOwn(environment, variable)
    const present = has && value !== ''
    const withDefault = () =>
        interpolateComposeText(argument, environment, path, issues)
    switch (operator) {
        case '':
            if (!has)
                unresolved(issues, {
                    variable,
                    expression,
                    path,
                    reason: 'not-set',
                    message: `${path === '' ? 'The file' : path} uses ${expression}, which the environment does not set.`,
                })
            return value
        case ':-':
            return present ? value : withDefault()
        case '-':
            return has ? value : withDefault()
        case ':?':
            if (!present) {
                unresolved(issues, {
                    variable,
                    expression,
                    path,
                    reason: 'required',
                    message:
                        argument.trim() === ''
                            ? `${path === '' ? 'The file' : path} requires ${variable}, which the environment does not set.`
                            : `${path === '' ? 'The file' : path} requires ${variable}: ${argument}`,
                })
                return ''
            }
            return value
        case '?':
            if (!has) {
                unresolved(issues, {
                    variable,
                    expression,
                    path,
                    reason: 'required',
                    message:
                        argument.trim() === ''
                            ? `${path === '' ? 'The file' : path} requires ${variable}, which the environment does not set.`
                            : `${path === '' ? 'The file' : path} requires ${variable}: ${argument}`,
                })
                return ''
            }
            return value
        case ':+':
            return present ? withDefault() : ''
        case '+':
            return has ? withDefault() : ''
        default:
            return withDefault()
    }
}

/** Interpolate every string VALUE of a parsed document; keys are compared, never substituted. */
function interpolateTree(
    value: YamlValue,
    path: string,
    environment: Readonly<Record<string, string>>,
    issues: ComposeInterpolationIssue[]
): YamlValue {
    if (typeof value === 'string')
        return interpolateComposeText(value, environment, path, issues)
    if (Array.isArray(value))
        return value.map((entry, index) =>
            interpolateTree(
                entry,
                `${path}[${String(index)}]`,
                environment,
                issues
            )
        )
    if (value !== null && typeof value === 'object') {
        const out: Record<string, YamlValue> = {}
        for (const [key, entry] of Object.entries(value))
            out[key] = interpolateTree(
                entry,
                path === '' ? key : `${path}.${key}`,
                environment,
                issues
            )
        return out
    }
    return value
}

/**
 * Read a `.env` file the way `docker compose` does: comments and blank lines ignored, an
 * optional `export `, single-quoted values literal, double-quoted values unescaped, an
 * unquoted value's trailing comment removed, and `${VAR}` in a value read from the keys above.
 */
export function parseDotEnv(source: string): DotEnvResult {
    const values: Record<string, string> = {}
    const problems: string[] = []
    const unresolvedIssues: ComposeInterpolationIssue[] = []
    const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/)
    lines.forEach((line, index) => {
        const trimmed = line.trim()
        if (trimmed === '' || trimmed.startsWith('#')) return
        const withoutExport = trimmed.startsWith('export ')
            ? trimmed.slice('export '.length).trim()
            : trimmed
        const at = withoutExport.indexOf('=')
        if (at <= 0) {
            if (VARIABLE_NAME.test(withoutExport)) {
                // Docker's `.env` allows a bare name: the variable is set and empty.
                values[withoutExport] = ''
                return
            }
            problems.push(
                `Line ${String(index + 1)} is not a KEY=value line and was ignored.`
            )
            return
        }
        const key = withoutExport.slice(0, at).trim()
        if (!VARIABLE_NAME.test(key)) {
            problems.push(
                `Line ${String(index + 1)}: “${key}” is not a valid variable name.`
            )
            return
        }
        const raw = withoutExport.slice(at + 1).trim()
        let value: string
        let expand = true
        if (raw.startsWith("'")) {
            const close = raw.indexOf("'", 1)
            expand = false
            if (close < 0) {
                problems.push(
                    `Line ${String(index + 1)}: the single quote after ${key} is never closed.`
                )
                value = raw.slice(1)
            } else value = raw.slice(1, close)
        } else if (raw.startsWith('"')) {
            const close = closingDoubleQuote(raw)
            if (close < 0) {
                problems.push(
                    `Line ${String(index + 1)}: the double quote after ${key} is never closed.`
                )
                value = raw.slice(1)
            } else value = unescapeDoubleQuoted(raw.slice(1, close))
        } else {
            value = raw.replace(/\s+#.*$/, '').trim()
        }
        values[key] = expand
            ? interpolateComposeText(
                  value,
                  values,
                  `.env:${key}`,
                  unresolvedIssues
              )
            : value
    })
    return { values, problems, unresolved: unresolvedIssues }
}

function closingDoubleQuote(raw: string): number {
    for (let index = 1; index < raw.length; index += 1) {
        if (raw[index] === '\\') {
            index += 1
            continue
        }
        if (raw[index] === '"') return index
    }
    return -1
}

function unescapeDoubleQuoted(value: string): string {
    return value.replace(/\\(.)/g, (_, escaped: string) => {
        switch (escaped) {
            case 'n':
                return '\n'
            case 'r':
                return '\r'
            case 't':
                return '\t'
            case '\\':
                return '\\'
            case '"':
                return '"'
            default:
                return escaped
        }
    })
}

// ── reading values ───────────────────────────────────────────────────────────

/** `environment` is a map or a list of `KEY=value`. */
function readEnvironment(value: YamlValue | undefined): Record<string, string> {
    const out: Record<string, string> = {}
    if (Array.isArray(value)) {
        for (const entry of value) {
            const text = asText(entry)
            if (text === null) continue
            const at = text.indexOf('=')
            if (at > 0) out[text.slice(0, at)] = text.slice(at + 1)
            else out[text] = ''
        }
    } else {
        for (const [key, entry] of Object.entries(asRecord(value)))
            out[key] = asText(entry) ?? ''
    }
    return out
}

function readPort(entry: YamlValue): ComposeService['ports'][number] | null {
    if (typeof entry === 'number')
        return {
            container: entry,
            published: null,
            protocol: guessProtocol(entry),
        }
    if (typeof entry === 'string') {
        const [spec = '', proto] = entry.split('/')
        const parts = spec.split(':')
        const container = Number(parts[parts.length - 1])
        if (!Number.isInteger(container) || container < 1) return null
        const published =
            parts.length > 1 ? Number(parts[parts.length - 2]) : null
        return {
            container,
            published:
                published !== null && Number.isInteger(published)
                    ? published
                    : null,
            protocol: proto === 'udp' ? 'udp' : guessProtocol(container),
        }
    }
    const long = asRecord(entry)
    const container = Number(long.target)
    if (!Number.isInteger(container)) return null
    const published = Number(long.published)
    return {
        container,
        published: Number.isInteger(published) ? published : null,
        protocol: long.protocol === 'udp' ? 'udp' : guessProtocol(container),
    }
}

/**
 * A short or long volume entry. Short form is `source:target[:mode]`; a source starting with
 * `.`, `/` or `~` is a host path, anything else names a volume.
 */
function readVolume(entry: YamlValue): ComposeVolume | null {
    if (typeof entry === 'string') {
        const parts = entry.split(':')
        if (parts.length === 1) {
            const target = parts[0] ?? ''
            return target.startsWith('/')
                ? {
                      source: '',
                      target,
                      named: false,
                      readOnly: false,
                      type: 'anonymous',
                  }
                : null
        }
        const source = parts[0] ?? ''
        const target = parts[1] ?? ''
        if (!target.startsWith('/')) return null
        const mode = parts[2] ?? ''
        if (source === '')
            return {
                source: '',
                target,
                named: false,
                readOnly: mode.split(',').includes('ro'),
                type: 'anonymous',
            }
        const named = !/^[./~]/.test(source)
        return {
            source,
            target,
            named,
            readOnly: mode.split(',').includes('ro'),
            type: named ? 'volume' : 'bind',
        }
    }
    const long = asRecord(entry)
    const target = asText(long.target) ?? ''
    if (!target.startsWith('/')) return null
    const rawType = asText(long.type)
    const type: ComposeVolume['type'] =
        rawType === 'bind' || rawType === 'tmpfs' || rawType === 'volume'
            ? rawType
            : 'volume'
    return {
        source: asText(long.source) ?? '',
        target,
        named: type === 'volume' && (asText(long.source) ?? '') !== '',
        readOnly: long.read_only === true,
        type,
    }
}

/** Compose durations (`10s`, `1m30s`, `500ms`) as whole seconds, for the runner's probe. */
export function composeSecondsOf(value: YamlValue | undefined): number | null {
    if (typeof value === 'number')
        return Number.isFinite(value) ? Math.max(0, Math.round(value)) : null
    if (typeof value !== 'string') return null
    const text = value.trim()
    if (text === '') return null
    const plain = Number(text)
    if (Number.isFinite(plain)) return Math.max(0, Math.round(plain))
    const part = /(\d+(?:\.\d+)?)(ms|us|ns|h|m|s)/g
    let total = 0
    let matched = false
    for (const match of text.matchAll(part)) {
        matched = true
        const amount = Number(match[1])
        const unit = match[2]
        const seconds =
            unit === 'h'
                ? amount * 3600
                : unit === 'm'
                  ? amount * 60
                  : unit === 's'
                    ? amount
                    : amount / 1000
        total += seconds
    }
    if (!matched) return null
    return Math.max(0, Math.round(total))
}

function readHealthcheck(
    value: YamlValue | undefined
): ComposeHealthcheck | null {
    const node = asRecord(value)
    if (Object.keys(node).length === 0) return null
    const testNode = node.test
    const test = Array.isArray(testNode)
        ? testNode.map((part) => asText(part) ?? '').join(' ')
        : asText(testNode)
    return {
        test: test === null || test.trim() === '' ? null : test,
        intervalSeconds: composeSecondsOf(node.interval),
        timeoutSeconds: composeSecondsOf(node.timeout),
        retries:
            Number.isInteger(Number(node.retries)) && node.retries !== undefined
                ? Number(node.retries)
                : null,
        startPeriodSeconds: composeSecondsOf(node.start_period),
        disabled: node.disable === true,
    }
}

function readVersionedDepends(dependsRaw: YamlValue | undefined): string[] {
    if (Array.isArray(dependsRaw))
        return dependsRaw
            .map((entry) => asText(entry) ?? '')
            .filter((entry) => entry !== '')
    return Object.keys(asRecord(dependsRaw))
}

export function parseCompose(
    source: string,
    options: ComposeParseOptions = {}
): ParsedCompose {
    const parsed = parseYaml(source)
    if (!parsed.ok) {
        return {
            services: [],
            namedVolumes: [],
            networks: [],
            errors: [`Line ${String(parsed.line)}: ${parsed.error}`],
            unresolved: [],
        }
    }
    const unresolvedIssues: ComposeInterpolationIssue[] = []
    const document = interpolateTree(
        parsed.value,
        '',
        options.environment ?? {},
        unresolvedIssues
    )
    const root = asRecord(document)
    const servicesNode = asRecord(root.services)
    const errors: string[] = []
    if (Object.keys(servicesNode).length === 0)
        errors.push('The file has no “services:” section.')

    const services: ComposeService[] = []
    for (const [name, raw] of Object.entries(servicesNode)) {
        const node = asRecord(raw)
        const build = node.build
        const deploy = asRecord(node.deploy)
        const volumes = asList(node.volumes)
            .map(readVolume)
            .filter(
                (volume): volume is NonNullable<typeof volume> =>
                    volume !== null
            )
        const healthcheckConfig = readHealthcheck(node.healthcheck)
        services.push({
            name,
            image: asText(node.image),
            build:
                typeof build === 'string'
                    ? build
                    : asText(asRecord(build).context),
            dockerfile: asText(asRecord(build).dockerfile),
            command: Array.isArray(node.command)
                ? node.command.map((part) => asText(part) ?? '').join(' ')
                : asText(node.command),
            ports: asList(node.ports)
                .map(readPort)
                .filter(
                    (port): port is NonNullable<typeof port> => port !== null
                ),
            expose: asList(node.expose)
                .map((entry) => Number(entry))
                .filter((entry) => Number.isInteger(entry)),
            dependsOn: readVersionedDepends(node.depends_on),
            environment: readEnvironment(node.environment),
            volumes,
            replicas:
                Number.isInteger(Number(deploy.replicas)) &&
                deploy.replicas !== undefined
                    ? Number(deploy.replicas)
                    : null,
            healthcheck: healthcheckConfig?.test ?? null,
            healthcheckConfig,
            labels: readEnvironment(node.labels),
            profiles: asList(node.profiles)
                .map((entry) => asText(entry) ?? '')
                .filter((entry) => entry !== ''),
            restart: asText(node.restart),
        })
    }
    for (const service of services) {
        for (const dependency of service.dependsOn) {
            if (!services.some((entry) => entry.name === dependency)) {
                errors.push(
                    `${service.name} depends on “${dependency}”, which is not defined in the file.`
                )
            }
        }
    }
    return {
        services,
        namedVolumes: Object.keys(asRecord(root.volumes)),
        networks: Object.keys(asRecord(root.networks)),
        errors,
        unresolved: unresolvedIssues,
    }
}

// ── classifying a compose service ────────────────────────────────────────────

export function primitiveOf(service: ComposeService): Primitive {
    const known = knownImage(service.image)
    const image = (service.image ?? '').toLowerCase()
    if (known?.kind === 'database') {
        if (/redis|valkey|memcached/.test(image)) return 'cache'
        if (/rabbitmq|kafka|nats/.test(image)) return 'queue'
        if (/elasticsearch|opensearch|meilisearch|typesense/.test(image))
            return 'search'
        return 'database'
    }
    if (/minio|seaweed/.test(image)) return 'object-storage'
    if (known?.kind === 'proxy')
        return /traefik|haproxy|envoy|kong|nginx|caddy/.test(image)
            ? 'proxy'
            : 'gateway'
    if (known?.kind === 'tool') return 'tool'
    const command = (service.command ?? '').toLowerCase()
    if (
        /\bcron\b|crond|supercronic/.test(command) ||
        service.name.toLowerCase().includes('cron')
    )
        return 'cron'
    if (
        /worker|celery|sidekiq|queue:work|consumer/.test(
            `${service.name} ${command}`.toLowerCase()
        )
    )
        return 'worker'
    if (/migrate|seed|init/.test(service.name.toLowerCase())) return 'job'
    if (
        service.ports.length === 0 &&
        service.expose.length === 0 &&
        service.image === null
    )
        return 'worker'
    return 'webapp'
}

// ── references between services ──────────────────────────────────────────────

/**
 * Services a compose service talks to without saying so in `depends_on`: its environment mentions
 * `redis://cache:6379` or `db:5432`. Those become bindings with the variable that carried them.
 */
export function findReferences(
    service: ComposeService,
    all: readonly ComposeService[]
): { target: string; envVar: string; port: number | null }[] {
    const found: { target: string; envVar: string; port: number | null }[] = []
    for (const [envVar, value] of Object.entries(service.environment)) {
        for (const other of all) {
            if (other.name === service.name) continue
            const pattern = new RegExp(
                `(^|[/@\\s=,])${other.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(:(\\d+))?([/\\s,?]|$)`
            )
            const match = pattern.exec(value)
            if (match) {
                found.push({
                    target: other.name,
                    envVar,
                    port: match[3] === undefined ? null : Number(match[3]),
                })
            }
        }
    }
    return found
}

// ── the plan ─────────────────────────────────────────────────────────────────

export interface PlannedPort {
    number: number
    name: string
    protocol: PortProtocol
    exposure: Exposure
    publishedAs: number | null
    /** Why this exposure: shown beside the choice so it can be changed with eyes open. */
    why: string
}

export interface PlannedVolume {
    source: string
    target: string
    /** A named volume the platform keeps; a bind mount keeps only its target. */
    named: boolean
    readOnly: boolean
}

export interface PlannedComponent {
    name: string
    primitive: Primitive
    image: string | null
    build: string | null
    /** The Dockerfile named by the compose file, relative to the build context. */
    dockerfile: string | null
    command: string | null
    replicas: number
    ports: PlannedPort[]
    composeService: string
    stateful: boolean
    volumes: PlannedVolume[]
    /** The values the file (after interpolation) gives this service. */
    environment: Record<string, string>
    healthcheck: ComposeHealthcheck | null
}

export interface PlannedService {
    name: string
    components: PlannedComponent[]
}

export interface PlannedBinding {
    consumer: string
    provider: string
    port: number | null
    alias: string
    envVar: string | null
    why: string
}

export interface SplitPlan {
    services: PlannedService[]
    bindings: PlannedBinding[]
    warnings: string[]
}

export type SplitMode =
    | { type: 'split' }
    | { type: 'group'; groups: Record<string, string> }
    | { type: 'single'; name: string }

/** A platform service (and component) name: lowercase, digits and dashes. */
export function platformNameOf(name: string): string {
    return (
        name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'service'
    )
}

/** The DNS name a consumer uses. Compose allows `_`; a binding alias does not. */
function dnsAliasOf(name: string): string {
    const lower = name.toLowerCase()
    return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(lower) && lower.length <= 63
        ? lower
        : platformNameOf(name)
}

function uniqueName(base: string, used: Set<string>): string {
    let name = base
    for (let n = 2; used.has(name); n += 1) name = `${base}-${String(n)}`
    used.add(name)
    return name
}

function exposureFor(
    service: ComposeService,
    primitive: Primitive,
    port: ComposeService['ports'][number]
): { exposure: Exposure; why: string } {
    if (
        primitive === 'database' ||
        primitive === 'cache' ||
        primitive === 'queue' ||
        primitive === 'search'
    ) {
        return port.published !== null
            ? {
                  exposure: 'project',
                  why: `A ${primitive} is shared with the project, not the internet. The compose file publishes ${String(port.published)} to the host; that is kept only if you opt in.`,
              }
            : {
                  exposure: 'project',
                  why: `A ${primitive} port is shared with the project, not the internet.`,
              }
    }
    if (primitive === 'worker' || primitive === 'cron' || primitive === 'job') {
        return {
            exposure: 'service',
            why: 'A worker is not meant to be called from outside its own service.',
        }
    }
    if (primitive === 'tool')
        return {
            exposure: 'project',
            why: 'A tool is for the people and services of the project.',
        }
    const http = port.protocol === 'http' || port.protocol === 'https'
    if (
        http &&
        (port.published === 80 ||
            port.published === 443 ||
            port.published === 8080 ||
            primitive === 'webapp' ||
            primitive === 'static-site' ||
            primitive === 'gateway' ||
            primitive === 'proxy')
    ) {
        return {
            exposure: 'public',
            why:
                port.published !== null
                    ? `The compose file publishes ${String(port.published)} to the host: a router will serve it.`
                    : 'It is a web-facing service: a router will serve it.',
        }
    }
    if (service.expose.includes(port.container) || http)
        return {
            exposure: 'project',
            why: 'Other services of the project call it; nothing public.',
        }
    return { exposure: 'project', why: 'Shared with the project by default.' }
}

export function planSplit(
    parsed: ParsedCompose,
    mode: SplitMode = { type: 'split' }
): SplitPlan {
    const warnings: string[] = [
        ...parsed.errors,
        ...parsed.unresolved.map((issue) => issue.message),
    ]
    const componentOf = (service: ComposeService): PlannedComponent => {
        const primitive = primitiveOf(service)
        const detected = detectPorts({
            name: service.name,
            image: service.image,
            env: service.environment,
        })
        const ports: PlannedPort[] = service.ports.map((port) => {
            const decision = exposureFor(service, primitive, port)
            return {
                number: port.container,
                name:
                    detected.find((entry) => entry.number === port.container)
                        ?.name ?? portName(port.container),
                protocol: port.protocol,
                exposure: decision.exposure,
                publishedAs: port.published,
                why: decision.why,
            }
        })
        for (const number of service.expose) {
            if (!ports.some((port) => port.number === number)) {
                ports.push({
                    number,
                    name: portName(number),
                    protocol: guessProtocol(number),
                    exposure: 'project',
                    publishedAs: null,
                    why: 'Listed under “expose:”: reachable by other services only.',
                })
            }
        }
        if (
            ports.length === 0 &&
            primitive !== 'worker' &&
            primitive !== 'cron' &&
            primitive !== 'job'
        ) {
            const guess = detected[0]
            const webFacing = primitive === 'webapp' || primitive === 'api'
            if (guess) {
                // A guessed web port stays inside the project until an operator opens it; a data store's
                // well-known port gets the exposure its primitive normally has.
                const decision = webFacing
                    ? { exposure: 'project' as const }
                    : exposureFor(service, primitive, {
                          container: guess.number,
                          published: null,
                          protocol: guess.protocol,
                      })
                ports.push({
                    number: guess.number,
                    name: guess.name,
                    protocol: guess.protocol,
                    exposure: decision.exposure,
                    publishedAs: null,
                    why: `No port is declared; ${guess.evidence}`,
                })
                if (webFacing)
                    warnings.push(
                        `${service.name} declares no port: ${String(guess.number)} was detected. Check it.`
                    )
            } else if (webFacing) {
                warnings.push(
                    `${service.name} declares no port and none could be detected. Add one before it can be routed.`
                )
            }
        }
        const stateful =
            primitive === 'database' ||
            primitive === 'queue' ||
            primitive === 'search' ||
            primitive === 'object-storage'
        // A value the file interpolates but nothing supplies is NOT written to the service: the
        // issue names it, and an empty string would look like a deliberate value.
        const environmentPath = `services.${service.name}.environment`
        const environmentIssues = parsed.unresolved.filter(
            (issue) =>
                issue.path === environmentPath ||
                issue.path.startsWith(`${environmentPath}.`) ||
                issue.path.startsWith(`${environmentPath}[`)
        )
        const listFormIssue = environmentIssues.some((issue) =>
            issue.path.startsWith(`${environmentPath}[`)
        )
        const environment = Object.fromEntries(
            Object.entries(service.environment).filter(([key, value]) => {
                if (
                    environmentIssues.some(
                        (issue) => issue.path === `${environmentPath}.${key}`
                    )
                )
                    return false
                return !(listFormIssue && value === '')
            })
        )
        return {
            name: platformNameOf(service.name),
            primitive,
            image: service.image === '' ? null : service.image,
            build: service.build,
            dockerfile: service.dockerfile,
            command: service.command,
            replicas:
                service.replicas ??
                (stateful
                    ? 1
                    : primitive === 'cron' || primitive === 'job'
                      ? 0
                      : 1),
            ports,
            composeService: service.name,
            stateful,
            volumes: service.volumes
                .filter((volume) => volume.target !== '')
                .map((volume) => ({
                    source: volume.source,
                    target: volume.target,
                    named: volume.named,
                    readOnly: volume.readOnly,
                })),
            environment,
            healthcheck: service.healthcheckConfig,
        }
    }

    const active = parsed.services.filter(
        (service) => service.profiles.length === 0
    )
    const skipped = parsed.services.filter(
        (service) => service.profiles.length > 0
    )
    if (skipped.length > 0) {
        warnings.push(
            `${skipped.map((service) => service.name).join(', ')} use compose profiles and were left out. Add them back if you want them.`
        )
    }
    for (const service of active) {
        for (const volume of service.volumes) {
            if (volume.named || volume.source === '') continue
            warnings.push(
                `${service.name} binds ${volume.source} into ${volume.target}; the import keeps the mount point as a managed volume, not the host path.`
            )
        }
    }

    /** Component names must be unique inside one service: `web` and `Web` are one name after slugging. */
    const distinctComponents = (
        components: PlannedComponent[]
    ): PlannedComponent[] => {
        const used = new Set<string>()
        return components.map((component) => ({
            ...component,
            name: uniqueName(component.name, used),
        }))
    }

    let services: PlannedService[]
    if (mode.type === 'single') {
        services = [
            {
                name: platformNameOf(mode.name),
                components: distinctComponents(active.map(componentOf)),
            },
        ]
    } else if (mode.type === 'group') {
        const byGroup = new Map<string, PlannedComponent[]>()
        for (const service of active) {
            const group = mode.groups[service.name] ?? service.name
            byGroup.set(group, [
                ...(byGroup.get(group) ?? []),
                componentOf(service),
            ])
        }
        const used = new Set<string>()
        services = [...byGroup.entries()].map(([name, components]) => ({
            name: uniqueName(platformNameOf(name), used),
            components: distinctComponents(components),
        }))
    } else {
        const used = new Set<string>()
        services = active.map((service) => ({
            name: uniqueName(platformNameOf(service.name), used),
            components: [componentOf(service)],
        }))
    }

    const serviceOfCompose = (composeName: string): string | undefined =>
        services.find((service) =>
            service.components.some(
                (component) => component.composeService === composeName
            )
        )?.name

    const bindings: PlannedBinding[] = []
    const renamedAliases = new Set<string>()
    // One binding per consumer and provider. A later clue (an environment variable that names the
    // provider) fills in what an earlier one (depends_on) could not say: the port and the variable.
    const add = (binding: PlannedBinding) => {
        if (binding.consumer === binding.provider) return
        const existing = bindings.find(
            (entry) =>
                entry.consumer === binding.consumer &&
                entry.provider === binding.provider
        )
        if (!existing) {
            bindings.push(binding)
            return
        }
        existing.port ??= binding.port
        existing.envVar ??= binding.envVar
        if (!existing.why.includes(binding.why))
            existing.why = `${existing.why} ${binding.why}`
    }
    for (const service of active) {
        const consumer = serviceOfCompose(service.name)
        if (!consumer) continue
        for (const dependency of service.dependsOn) {
            const provider = serviceOfCompose(dependency)
            if (provider) {
                const alias = dnsAliasOf(dependency)
                if (alias !== dependency && !renamedAliases.has(dependency)) {
                    renamedAliases.add(dependency)
                    warnings.push(
                        `${dependency} is reachable as “${alias}”: compose allows characters a binding name does not.`
                    )
                }
                add({
                    consumer,
                    provider,
                    port: null,
                    alias,
                    envVar: null,
                    why: 'It is listed under depends_on.',
                })
            }
        }
        for (const reference of findReferences(service, active)) {
            const provider = serviceOfCompose(reference.target)
            if (provider) {
                const alias = dnsAliasOf(reference.target)
                if (
                    alias !== reference.target &&
                    !renamedAliases.has(reference.target)
                ) {
                    renamedAliases.add(reference.target)
                    warnings.push(
                        `${reference.target} is reachable as “${alias}”: compose allows characters a binding name does not.`
                    )
                }
                add({
                    consumer,
                    provider,
                    port: reference.port,
                    alias,
                    envVar: reference.envVar,
                    why: `${reference.envVar} points at ${reference.target}.`,
                })
            }
        }
    }
    return { services, bindings, warnings }
}

/**
 * Splits ONE compose service into several components: one per Procfile-style process it runs, or
 * one per listening port when it serves several protocols (an app with an HTTP port and a gRPC
 * port, a broker with its AMQP and management ports). Each component keeps the image; they
 * differ by command and ports.
 */
export function splitComponents(
    component: PlannedComponent,
    by: 'port' | { processes: { name: string; command: string }[] }
): PlannedComponent[] {
    if (by === 'port') {
        if (component.ports.length < 2) return [component]
        return component.ports.map((port) => ({
            ...component,
            name: `${component.name}-${port.name}`,
            ports: [port],
            volumes: [],
        }))
    }
    if (by.processes.length < 2) return [component]
    return by.processes.map((process, index) => ({
        ...component,
        name: `${component.name}-${process.name}`,
        command: process.command,
        primitive: /worker|queue|consumer/.test(process.name)
            ? 'worker'
            : /cron|schedule|clock/.test(process.name)
              ? 'cron'
              : /release|migrate/.test(process.name)
                ? 'job'
                : component.primitive,
        // Only the first keeps the ports and volumes: the others are background processes of the same image.
        ports: index === 0 ? component.ports : [],
        volumes: index === 0 ? component.volumes : [],
        replicas: index === 0 ? component.replicas : 1,
    }))
}

// ── carrying the file's runtime facts into the draft ─────────────────────────

/** The shell command a compose health check runs, without compose's `CMD`/`CMD-SHELL` wrapper. */
export function healthCommandOf(test: string | null): string | null {
    if (test === null) return null
    const trimmed = test.trim()
    if (trimmed === '' || trimmed === 'NONE' || trimmed.startsWith('NONE '))
        return null
    if (trimmed.startsWith('CMD-SHELL '))
        return trimmed.slice('CMD-SHELL '.length).trim()
    if (trimmed.startsWith('CMD ')) return trimmed.slice('CMD '.length).trim()
    return trimmed
}

/**
 * A compose `healthcheck:` as the runner's probe. Compose's test is a command that exits 0, so it
 * always maps to `exec`; an HTTP probe would invent a URL the file never declared. Null means the
 * service declared none and the primitive's own default stays.
 */
export function healthFromCompose(
    check: ComposeHealthcheck | null
): HealthProbe | null {
    if (check === null || check.disabled || check.test === null) return null
    const command = healthCommandOf(check.test)
    if (command === null) return null
    const interval = Math.max(1, check.intervalSeconds ?? 10)
    const timeout = Math.min(
        Math.max(1, check.timeoutSeconds ?? 3),
        interval - 1
    )
    return {
        type: 'exec',
        port: null,
        scheme: 'http',
        method: 'GET',
        path: '',
        command,
        intervalSeconds: interval,
        timeoutSeconds: timeout,
        failureThreshold: Math.max(1, check.retries ?? 3),
        successThreshold: 1,
        startPeriodSeconds: Math.max(0, check.startPeriodSeconds ?? 0),
    }
}

/**
 * Compose mounts as the runner's typed volumes. The platform keeps a managed volume at every
 * target: a named compose volume is persistent, a bind mount's target becomes scratch space
 * (the host path it named is not carried, which the plan warns about).
 */
export function volumesFromCompose(
    volumes: readonly PlannedVolume[]
): RunnerVolume[] {
    return volumes
        .filter((volume) => volume.target.startsWith('/'))
        .map((volume) => ({
            mountPath: volume.target,
            sizeGiB: 1,
            persistent: volume.named,
        }))
}

// ── a compose file read through a provider ───────────────────────────────────

/**
 * Turn the detector's compose services into the same shape `parseCompose` produces, so a
 * compose file read from a repository goes through exactly the same planner as one pasted
 * into the form.
 */
export function composeServicesFromDetection(
    input: {
        composeServices?: readonly DetectedComposeService[]
    },
    options: {
        environment?: Readonly<Record<string, string>>
        /** Issues found while interpolating are appended here when the caller collects them. */
        unresolved?: ComposeInterpolationIssue[]
    } = {}
): ComposeService[] {
    const environment = options.environment
    const issues = options.unresolved ?? []
    // Without an environment the file is read AS WRITTEN: the value stays literal and the
    // expression is still reported. That is what a snapshot needs, so a later check of the same
    // file compares the same text instead of resolving it against an environment it no longer has.
    const text = (value: string, path: string): string => {
        if (environment === undefined) {
            interpolateComposeText(value, {}, path, issues)
            return value
        }
        return interpolateComposeText(value, environment, path, issues)
    }
    return (input.composeServices ?? []).map((service) => {
        const servicePath = `services.${service.name}`
        const environmentValues: Record<string, string> = {}
        for (const [key, value] of Object.entries(service.environment ?? {}))
            environmentValues[key] = text(
                value,
                `${servicePath}.environment.${key}`
            )
        const health = service.healthCheck
        const healthcheckConfig: ComposeHealthcheck | null =
            health === undefined
                ? null
                : {
                      test:
                          (health.test ?? []).join(' ').trim() === ''
                              ? null
                              : (health.test ?? []).join(' '),
                      intervalSeconds: health.interval ?? null,
                      timeoutSeconds: health.timeout ?? null,
                      retries: health.retries ?? null,
                      startPeriodSeconds: health.startPeriod ?? null,
                      disabled: false,
                  }
        return {
            name: service.name,
            image:
                service.image.trim() === ''
                    ? null
                    : text(service.image, `${servicePath}.image`),
            build: service.build?.context ?? service.build?.dockerfile ?? null,
            dockerfile: service.build?.dockerfile ?? null,
            command:
                service.command === undefined || service.command.trim() === ''
                    ? null
                    : text(service.command, `${servicePath}.command`),
            ports: (service.ports ?? []).map((port) => ({
                container: port,
                published: null,
                protocol: guessProtocol(port),
            })),
            expose: [],
            dependsOn: [...(service.dependsOn ?? [])],
            environment: environmentValues,
            volumes: (service.volumes ?? [])
                .map((entry) =>
                    readVolume(text(entry, `${servicePath}.volumes`))
                )
                .filter(
                    (volume): volume is NonNullable<typeof volume> =>
                        volume !== null
                ),
            replicas: service.replicas ?? null,
            healthcheck: healthcheckConfig?.test ?? null,
            healthcheckConfig,
            labels: Object.fromEntries(
                Object.entries(service.labels ?? {}).map(([key, value]) => [
                    key,
                    text(value, `${servicePath}.labels.${key}`),
                ])
            ),
            profiles: [],
            restart: service.restart ?? null,
        }
    })
}

/** A whole parsed file from a provider detection, for `planSplit`. */
export function composeFromDetection(input: {
    composeServices?: readonly DetectedComposeService[]
    /** Values `${VAR}` reads; without them a literal becomes a typed issue. */
    environment?: Readonly<Record<string, string>>
}): ParsedCompose {
    const unresolved: ComposeInterpolationIssue[] = []
    const services = composeServicesFromDetection(input, {
        ...(input.environment === undefined
            ? {}
            : { environment: input.environment }),
        unresolved,
    })
    return {
        services,
        namedVolumes: [],
        networks: [],
        errors:
            services.length === 0
                ? [
                      'The compose file declares no service the platform can read.',
                  ]
                : [],
        unresolved,
    }
}

/** The proposal a repository-read compose file produces, for the chosen shape. */
export function planFromDetection(
    input: {
        composeServices?: readonly DetectedComposeService[]
        composeFile?: string
        environment?: Readonly<Record<string, string>>
    },
    mode: SplitMode = { type: 'split' }
): { plan: SplitPlan; parsed: ParsedCompose } {
    const parsed = composeFromDetection(input)
    if (parsed.services.length === 0) {
        return {
            parsed,
            plan: { services: [], bindings: [], warnings: parsed.errors },
        }
    }
    return { plan: planSplit(parsed, mode), parsed }
}
