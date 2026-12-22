import type {
    ReleaseGateCandidateTarget,
    ReleaseGateCheckInput,
    ReleaseGateHttpCheck,
    ReleaseGateHttpMethod,
    ReleaseGateRunStatus,
    ReleaseGateTcpCheck,
} from '@deployer/runtime-contracts/modules/deployment/release-gate'

import type { ReleaseGateRefusalCode } from './release-gate.errors'

export const MAX_SMOKE_CHECKS = 50
export const DEFAULT_SMOKE_TIMEOUT_MS = 5_000
export const DEFAULT_SMOKE_RETRIES = 0
export const DEFAULT_EXPECTED_STATUS = { min: 200, max: 299 } as const

export type CheckRefusal = {
    readonly ok: false
    readonly code: ReleaseGateRefusalCode
    readonly reason: string
    readonly dependency?: string | null
    readonly manualPath?: string | null
}

export type PlannedStatusExpectation = {
    readonly min: number
    readonly max: number
}

export type PlannedHttpCheck = {
    readonly kind: 'http'
    readonly name: string
    readonly method: ReleaseGateHttpMethod
    readonly url: string
    readonly headers: Readonly<Record<string, string>>
    readonly body: string | null
    readonly expectedStatus: PlannedStatusExpectation
    readonly expectedBodyContains: string | null
    readonly expectedBodyNotContains: string | null
    readonly timeoutMs: number
    readonly retries: number
}

export type PlannedTcpCheck = {
    readonly kind: 'tcp'
    readonly name: string
    readonly host: string
    readonly port: number
    readonly timeoutMs: number
    readonly retries: number
}

export type PlannedScriptCheck = {
    readonly kind: 'script'
    readonly name: string
    readonly argv: readonly string[]
    readonly containerName: string | null
    readonly swarmServiceName: string | null
    readonly expectedExitCode: number
    readonly timeoutMs: number
    readonly retries: number
}

export type PlannedSmokeCheck =
    PlannedHttpCheck | PlannedTcpCheck | PlannedScriptCheck

export type SmokeCheckPlan =
    | { readonly ok: true; readonly planned: readonly PlannedSmokeCheck[] }
    | CheckRefusal

export type HttpProbeObservation = {
    readonly status: number | null
    readonly body: string
    readonly timedOut: boolean
    readonly error: string | null
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
}

export type TcpProbeObservation = {
    readonly connected: boolean
    readonly timedOut: boolean
    readonly error: string | null
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
}

export type ScriptProbeObservation = {
    readonly exitCode: number | null
    readonly timedOut: boolean
    readonly error: string | null
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
}

export type CheckJudgement = {
    readonly status: 'passed' | 'failed' | 'refused'
    readonly message: string | null
    readonly refusalCode: ReleaseGateRefusalCode | null
    readonly dependency: string | null
    readonly manualPath: string | null
}

function fail(
    code: ReleaseGateRefusalCode,
    reason: string,
    options: {
        readonly dependency?: string | null
        readonly manualPath?: string | null
    } = {}
): CheckRefusal {
    return {
        ok: false,
        code,
        reason,
        dependency: options.dependency ?? null,
        manualPath: options.manualPath ?? null,
    }
}

function isHttpProtocol(url: URL): boolean {
    return url.protocol === 'http:' || url.protocol === 'https:'
}

/**
 * Pure candidate validation: a candidate must name at least one private-lane
 * locator, and any URL must be an http(s) URL with a host.
 */
export function validateCandidateTarget(
    candidate: ReleaseGateCandidateTarget
): CheckRefusal | { readonly ok: true } {
    const locators = [
        candidate.host,
        candidate.url,
        candidate.containerName,
        candidate.swarmServiceName,
    ].filter((value): value is string => value !== undefined)
    if (locators.length === 0) {
        return fail(
            'candidate_target_missing',
            'No candidate target was supplied; the smoke gate refuses to run against an unnamed target'
        )
    }
    if (
        candidate.port !== undefined &&
        (!Number.isInteger(candidate.port) ||
            candidate.port < 1 ||
            candidate.port > 65_535)
    ) {
        return fail(
            'candidate_target_invalid',
            'The candidate port must be an integer between 1 and 65535'
        )
    }
    if (candidate.host !== undefined) {
        if (
            candidate.host.trim() === '' ||
            /\s/.test(candidate.host) ||
            candidate.host.includes('/')
        ) {
            return fail(
                'candidate_target_invalid',
                'The candidate host must be a hostname or IP address without scheme or path'
            )
        }
    }
    if (candidate.url !== undefined) {
        try {
            const parsed = new URL(candidate.url)
            if (!isHttpProtocol(parsed) || parsed.hostname === '') {
                return fail(
                    'candidate_target_invalid',
                    'The candidate URL must use http or https and name a host'
                )
            }
        } catch {
            return fail(
                'candidate_target_invalid',
                'The candidate URL is not a valid absolute URL'
            )
        }
    }
    for (const [label, value] of [
        ['containerName', candidate.containerName],
        ['swarmServiceName', candidate.swarmServiceName],
        ['network', candidate.network],
    ] as const) {
        if (value !== undefined && value.trim() === '') {
            return fail(
                'candidate_target_invalid',
                `The candidate ${label} must not be empty`
            )
        }
    }
    return { ok: true }
}

function resolveHttpUrl(
    candidate: ReleaseGateCandidateTarget,
    check: ReleaseGateHttpCheck
): { readonly ok: true; readonly url: string } | CheckRefusal {
    if (check.url !== undefined) {
        try {
            const parsed = new URL(check.url)
            if (!isHttpProtocol(parsed) || parsed.hostname === '') {
                return fail(
                    'http_target_invalid',
                    `HTTP check '${check.name}' must use an http or https URL`
                )
            }
            if (check.path !== undefined) {
                if (!check.path.startsWith('/')) {
                    return fail(
                        'http_target_invalid',
                        `HTTP check '${check.name}' path must start with /`
                    )
                }
                parsed.pathname = check.path
                parsed.search = ''
                parsed.hash = ''
            }
            return { ok: true, url: parsed.toString() }
        } catch {
            return fail(
                'http_target_invalid',
                `HTTP check '${check.name}' has an invalid URL`
            )
        }
    }

    let base: URL
    if (candidate.url !== undefined) {
        try {
            base = new URL(candidate.url)
        } catch {
            return fail(
                'http_target_invalid',
                `Candidate URL is invalid for HTTP check '${check.name}'`
            )
        }
        if (!isHttpProtocol(base) || base.hostname === '') {
            return fail(
                'http_target_invalid',
                `Candidate URL must be http(s) for HTTP check '${check.name}'`
            )
        }
        if (base.port === '' && candidate.port !== undefined) {
            base.port = String(candidate.port)
        }
    } else if (candidate.host !== undefined) {
        const port = candidate.port
        base = new URL(
            `http://${candidate.host}${port === undefined ? '' : `:${String(port)}`}`
        )
    } else {
        return fail(
            'http_target_missing',
            `HTTP check '${check.name}' needs a candidate url, candidate host or an explicit check url`
        )
    }

    if (check.path !== undefined) {
        if (!check.path.startsWith('/')) {
            return fail(
                'http_target_invalid',
                `HTTP check '${check.name}' path must start with /`
            )
        }
        base.pathname = check.path
        base.search = ''
        base.hash = ''
    }
    if (!isHttpProtocol(base) || base.hostname === '') {
        return fail(
            'http_target_invalid',
            `HTTP check '${check.name}' resolved to an invalid URL`
        )
    }
    return { ok: true, url: base.toString() }
}

function resolveTcpTarget(
    candidate: ReleaseGateCandidateTarget,
    check: ReleaseGateTcpCheck
):
    | { readonly ok: true; readonly host: string; readonly port: number }
    | CheckRefusal {
    let host = check.host ?? candidate.host
    let port = check.port ?? candidate.port
    if (host === undefined && candidate.url !== undefined) {
        try {
            const parsed = new URL(candidate.url)
            host = parsed.hostname
            if (port === undefined && parsed.port !== '') {
                port = Number(parsed.port)
            }
        } catch {
            return fail(
                'tcp_target_invalid',
                `Candidate URL is invalid for TCP check '${check.name}'`
            )
        }
    }
    if (host === undefined || host.trim() === '' || /\s/.test(host)) {
        return fail(
            'tcp_target_missing',
            `TCP check '${check.name}' needs a candidate host, explicit check host or candidate url`
        )
    }
    if (
        port === undefined ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65_535
    ) {
        return fail(
            'tcp_target_missing',
            `TCP check '${check.name}' needs an explicit or candidate port between 1 and 65535`
        )
    }
    return { ok: true, host, port }
}

function normalizeExpectedStatus(
    check: ReleaseGateHttpCheck
):
    | { readonly ok: true; readonly expected: PlannedStatusExpectation }
    | CheckRefusal {
    const raw = check.expectedStatus
    if (raw === undefined) {
        return { ok: true, expected: { ...DEFAULT_EXPECTED_STATUS } }
    }
    if (typeof raw === 'number') {
        if (!Number.isInteger(raw) || raw < 100 || raw > 599) {
            return fail(
                'check_plan_invalid',
                `HTTP check '${check.name}' expected status must be between 100 and 599`
            )
        }
        return { ok: true, expected: { min: raw, max: raw } }
    }
    if (
        !Number.isInteger(raw.min) ||
        !Number.isInteger(raw.max) ||
        raw.min < 100 ||
        raw.max > 599 ||
        raw.min > raw.max
    ) {
        return fail(
            'check_plan_invalid',
            `HTTP check '${check.name}' expected status range is invalid`
        )
    }
    return { ok: true, expected: { min: raw.min, max: raw.max } }
}

function planCheck(
    candidate: ReleaseGateCandidateTarget,
    check: ReleaseGateCheckInput
): { readonly ok: true; readonly check: PlannedSmokeCheck } | CheckRefusal {
    if (check.name.trim() === '') {
        return fail('check_plan_invalid', 'Every smoke check needs a name')
    }
    if (
        !Number.isInteger(check.timeoutMs) ||
        check.timeoutMs < 100 ||
        check.timeoutMs > 60_000
    ) {
        return fail(
            'check_plan_invalid',
            `Check '${check.name}' timeoutMs must be between 100 and 60000`
        )
    }
    if (
        !Number.isInteger(check.retries) ||
        check.retries < 0 ||
        check.retries > 5
    ) {
        return fail(
            'check_plan_invalid',
            `Check '${check.name}' retries must be between 0 and 5`
        )
    }

    if (check.kind === 'http') {
        const target = resolveHttpUrl(candidate, check)
        if (!target.ok) return target
        const expected = normalizeExpectedStatus(check)
        if (!expected.ok) return expected
        return {
            ok: true,
            check: {
                kind: 'http',
                name: check.name,
                method: check.method,
                url: target.url,
                headers: check.headers ?? {},
                body: check.body ?? null,
                expectedStatus: expected.expected,
                expectedBodyContains: check.expectedBodyContains ?? null,
                expectedBodyNotContains: check.expectedBodyNotContains ?? null,
                timeoutMs: check.timeoutMs,
                retries: check.retries,
            },
        }
    }
    if (check.kind === 'tcp') {
        const target = resolveTcpTarget(candidate, check)
        if (!target.ok) return target
        return {
            ok: true,
            check: {
                kind: 'tcp',
                name: check.name,
                host: target.host,
                port: target.port,
                timeoutMs: check.timeoutMs,
                retries: check.retries,
            },
        }
    }

    const rawCommand = check.command
    const argv = Array.isArray(rawCommand)
        ? rawCommand
        : ['/bin/sh', '-lc', rawCommand]
    if (argv.length === 0 || argv.some((part) => part.trim() === '')) {
        return fail(
            'check_plan_invalid',
            `Script check '${check.name}' needs a non-empty argv or command`
        )
    }
    const containerName = check.containerName ?? candidate.containerName
    const swarmServiceName = candidate.swarmServiceName
    if (containerName === undefined && swarmServiceName === undefined) {
        return fail(
            'script_target_missing',
            `Script check '${check.name}' needs a candidate containerName or swarmServiceName; it runs inside the candidate, never on the API host`
        )
    }
    if (
        !Number.isInteger(check.expectedExitCode) ||
        check.expectedExitCode < 0 ||
        check.expectedExitCode > 255
    ) {
        return fail(
            'check_plan_invalid',
            `Script check '${check.name}' expectedExitCode must be between 0 and 255`
        )
    }
    return {
        ok: true,
        check: {
            kind: 'script',
            name: check.name,
            argv: [...argv],
            containerName: containerName ?? null,
            swarmServiceName:
                containerName === undefined ? (swarmServiceName ?? null) : null,
            expectedExitCode: check.expectedExitCode,
            timeoutMs: check.timeoutMs,
            retries: check.retries,
        },
    }
}

/**
 * Validate and normalize a complete smoke plan. An empty check list is a
 * deliberate `not_configured` refusal: a gate enabled without checks never
 * silently passes and blocks the weight flip until checks exist.
 */
export function planSmokeChecks(
    candidate: ReleaseGateCandidateTarget,
    checks: readonly ReleaseGateCheckInput[]
): SmokeCheckPlan {
    if (checks.length === 0) {
        return fail(
            'not_configured',
            'The smoke gate is enabled but no checks are configured; refusing to allow the weight flip'
        )
    }
    if (checks.length > MAX_SMOKE_CHECKS) {
        return fail(
            'too_many_checks',
            `The smoke gate accepts at most ${String(MAX_SMOKE_CHECKS)} checks per run`
        )
    }
    const candidateCheck = validateCandidateTarget(candidate)
    if (!candidateCheck.ok) return candidateCheck

    const planned: PlannedSmokeCheck[] = []
    const names = new Set<string>()
    for (const check of checks) {
        if (names.has(check.name)) {
            return fail(
                'check_plan_invalid',
                `Duplicate smoke check name '${check.name}'`
            )
        }
        names.add(check.name)
        const result = planCheck(candidate, check)
        if (!result.ok) return result
        planned.push(result.check)
    }
    return { ok: true, planned }
}

export function plannedCheckTarget(check: PlannedSmokeCheck): string {
    switch (check.kind) {
        case 'http':
            return `${check.method} ${check.url}`
        case 'tcp':
            return `${check.host}:${String(check.port)}`
        case 'script':
            return check.containerName !== null
                ? `container:${check.containerName}`
                : `swarm-service:${check.swarmServiceName ?? 'unknown'}`
    }
}

export function plannedCheckSummary(check: PlannedSmokeCheck): {
    readonly name: string
    readonly kind: PlannedSmokeCheck['kind']
    readonly timeoutMs: number
    readonly retries: number
    readonly target: string
} {
    return {
        name: check.name,
        kind: check.kind,
        timeoutMs: check.timeoutMs,
        retries: check.retries,
        target: plannedCheckTarget(check),
    }
}

export function judgeHttpCheck(
    check: PlannedHttpCheck,
    observation: HttpProbeObservation
): CheckJudgement {
    if (
        observation.refusalCode !== undefined &&
        observation.refusalCode !== null
    ) {
        return {
            status: 'refused',
            message:
                observation.error ??
                `HTTP check '${check.name}' was refused (${observation.refusalCode})`,
            refusalCode: 'check_refused',
            dependency: observation.dependency ?? null,
            manualPath: observation.manualPath ?? null,
        }
    }
    if (observation.timedOut) {
        return {
            status: 'failed',
            message: `HTTP check '${check.name}' timed out after ${String(check.timeoutMs)}ms`,
            refusalCode: null,
            dependency: null,
            manualPath: null,
        }
    }
    if (observation.error !== null || observation.status === null) {
        return {
            status: 'failed',
            message: `HTTP check '${check.name}' failed: ${observation.error ?? 'no response'}`,
            refusalCode: null,
            dependency: null,
            manualPath: null,
        }
    }
    if (
        observation.status < check.expectedStatus.min ||
        observation.status > check.expectedStatus.max
    ) {
        const expected =
            check.expectedStatus.min === check.expectedStatus.max
                ? String(check.expectedStatus.min)
                : `${String(check.expectedStatus.min)}-${String(check.expectedStatus.max)}`
        return {
            status: 'failed',
            message: `HTTP check '${check.name}' returned status ${String(observation.status)}; expected ${expected}`,
            refusalCode: null,
            dependency: null,
            manualPath: null,
        }
    }
    if (
        check.expectedBodyContains !== null &&
        !observation.body.includes(check.expectedBodyContains)
    ) {
        return {
            status: 'failed',
            message: `HTTP check '${check.name}' response did not contain the expected body text`,
            refusalCode: null,
            dependency: null,
            manualPath: null,
        }
    }
    if (
        check.expectedBodyNotContains !== null &&
        observation.body.includes(check.expectedBodyNotContains)
    ) {
        return {
            status: 'failed',
            message: `HTTP check '${check.name}' response contained forbidden body text`,
            refusalCode: null,
            dependency: null,
            manualPath: null,
        }
    }
    return {
        status: 'passed',
        message: null,
        refusalCode: null,
        dependency: null,
        manualPath: null,
    }
}

export function judgeTcpCheck(
    check: PlannedTcpCheck,
    observation: TcpProbeObservation
): CheckJudgement {
    if (
        observation.refusalCode !== undefined &&
        observation.refusalCode !== null
    ) {
        return {
            status: 'refused',
            message:
                observation.error ??
                `TCP check '${check.name}' was refused (${observation.refusalCode})`,
            refusalCode: 'check_refused',
            dependency: observation.dependency ?? null,
            manualPath: observation.manualPath ?? null,
        }
    }
    if (observation.timedOut) {
        return {
            status: 'failed',
            message: `TCP check '${check.name}' timed out after ${String(check.timeoutMs)}ms connecting to ${check.host}:${String(check.port)}`,
            refusalCode: null,
            dependency: null,
            manualPath: null,
        }
    }
    if (!observation.connected) {
        return {
            status: 'failed',
            message: `TCP check '${check.name}' could not connect to ${check.host}:${String(check.port)}${observation.error === null ? '' : `: ${observation.error}`}`,
            refusalCode: null,
            dependency: null,
            manualPath: null,
        }
    }
    return {
        status: 'passed',
        message: null,
        refusalCode: null,
        dependency: null,
        manualPath: null,
    }
}

export function judgeScriptCheck(
    check: PlannedScriptCheck,
    observation: ScriptProbeObservation
): CheckJudgement {
    if (
        observation.refusalCode !== undefined &&
        observation.refusalCode !== null
    ) {
        return {
            status: 'refused',
            message:
                observation.error ??
                `Script check '${check.name}' was refused (${observation.refusalCode})`,
            refusalCode:
                observation.refusalCode === 'script_adapter_failed'
                    ? 'script_adapter_failed'
                    : 'script_target_unavailable',
            dependency: observation.dependency ?? null,
            manualPath: observation.manualPath ?? null,
        }
    }
    if (observation.timedOut) {
        return {
            status: 'failed',
            message: `Script check '${check.name}' timed out after ${String(check.timeoutMs)}ms`,
            refusalCode: null,
            dependency: null,
            manualPath: null,
        }
    }
    if (observation.exitCode === null) {
        return {
            status: 'failed',
            message: `Script check '${check.name}' did not produce an exit code${observation.error === null ? '' : `: ${observation.error}`}`,
            refusalCode: null,
            dependency: null,
            manualPath: null,
        }
    }
    if (observation.exitCode !== check.expectedExitCode) {
        return {
            status: 'failed',
            message: `Script check '${check.name}' exited ${String(observation.exitCode)}; expected ${String(check.expectedExitCode)}`,
            refusalCode: null,
            dependency: null,
            manualPath: null,
        }
    }
    return {
        status: 'passed',
        message: null,
        refusalCode: null,
        dependency: null,
        manualPath: null,
    }
}

export function aggregateGateStatus(
    checks: readonly { readonly status: 'passed' | 'failed' | 'refused' }[]
): ReleaseGateRunStatus {
    if (checks.some((check) => check.status === 'refused')) return 'refused'
    if (checks.some((check) => check.status === 'failed')) return 'failed'
    return 'passed'
}
