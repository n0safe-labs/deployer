import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { apiBase, publicRequest, request } from './api'
import {
    meshProfilePath,
    readCredentials,
    writeCredentials,
} from './credentials'
import { loginWithDeviceFlow } from './device-flow'

import type { Credentials } from './credentials'

export async function requireCredentials(): Promise<Credentials> {
    const credentials = await readCredentials()
    if (credentials === null) {
        throw new Error(
            'Not logged in. Run `deployer login --api <url>` first.'
        )
    }
    return credentials
}

/** Device-flow login; stores the credential file on approval. */
export async function login(apiUrl: string): Promise<Credentials> {
    const credentials = await loginWithDeviceFlow({
        apiUrl,
        onPrompt: (grant) => {
            process.stdout.write(
                `Open ${grant.verification_uri} and enter code ${grant.user_code}\n`
            )
            if (grant.verification_uri_complete !== undefined) {
                process.stdout.write(
                    `Or open ${grant.verification_uri_complete}\n`
                )
            }
        },
    })
    await writeCredentials(credentials)
    return credentials
}

type ProjectPage = {
    data: { id: string; name: string; updatedAt?: string }[]
    meta?: { total?: number }
}

export async function status(): Promise<string> {
    const credentials = await requireCredentials()
    const projects = await request<ProjectPage>(
        credentials,
        '/projects?limit=20'
    )
    if (projects.data.length === 0) return 'No projects.'
    return projects.data
        .map((project) => `${project.id}  ${project.name}`)
        .join('\n')
}

type TriggerResult = {
    deploymentId: string
    status: string
    message?: string
}

export async function deploy(
    serviceId: string,
    environment = 'production'
): Promise<string> {
    const credentials = await requireCredentials()
    const result = await request<TriggerResult>(
        credentials,
        '/deployments/trigger',
        { method: 'POST', body: { serviceId, environment } }
    )
    return `${result.deploymentId}  ${result.status}${result.message ? `  ${result.message}` : ''}`
}

type LogsResult = {
    logs: { timestamp: string; level: string; message: string }[]
}

export async function logs(deploymentId: string, limit = 100): Promise<string> {
    const credentials = await requireCredentials()
    const result = await request<LogsResult>(
        credentials,
        `/deployments/${encodeURIComponent(deploymentId)}/logs?limit=${String(limit)}`
    )
    return result.logs
        .map((entry) => `${entry.timestamp} ${entry.level}: ${entry.message}`)
        .join('\n')
}

export async function rollback(
    deploymentId: string,
    targetDeploymentId?: string
): Promise<string> {
    const credentials = await requireCredentials()
    let target = targetDeploymentId
    if (target === undefined) {
        const history = await request<{
            data?: { deploymentId?: string; id?: string }[]
        }>(
            credentials,
            `/deployments/${encodeURIComponent(deploymentId)}/rollbacks`
        )
        const previous = history.data?.[0]
        target = previous?.deploymentId ?? previous?.id
        if (target === undefined) {
            throw new Error(
                'No previous deployment to roll back to; pass a target deployment id'
            )
        }
    }
    await request(
        credentials,
        `/deployments/${encodeURIComponent(deploymentId)}/rollback`,
        { method: 'POST', body: { targetDeploymentId: target } }
    )
    return `Rolled back to ${target}`
}

/** The admission this node is on now, as `node.status` reports it (NET-059). */
export async function meshAdmission(): Promise<string> {
    const credentials = await requireCredentials()
    const result = await request<MeshAdmission | null>(
        credentials,
        '/mesh/overlay-admission'
    )
    if (result === null) {
        return 'No overlay admission to report: this node has no agent, or its agent predates the field.'
    }
    return result.admitted
        ? `Admitted ${result.address} on salt ${String(result.salt)} after ${String(result.attempts)} attempt(s)`
        : `Not admitted: ${String(result.attempts)} salts are all held by a lower node id (kept ${result.address}). Run \`deployer mesh retry-admission\`.`
}

/** What an overlay address admission came to, as `node.status`/`retryAdmission` report it (NET-059). */
type MeshAdmission = {
    salt: number
    address: string
    attempts: number
    admitted: boolean
}

/**
 * `mesh retry-admission`: settles this node's overlay address from the salt after the one it holds. The automatic pass
 * already retries a collision; this is the operator's way out when the peer that holds the address has not gossiped yet.
 */
export async function retryMeshAdmission(): Promise<string> {
    const credentials = await requireCredentials()
    const result = await request<MeshAdmission>(
        credentials,
        '/mesh/overlay-admission/retry',
        { method: 'POST', body: {} }
    )
    return result.admitted
        ? `Admitted ${result.address} on salt ${String(result.salt)} after ${String(result.attempts)} attempt(s)`
        : `No free address after ${String(result.attempts)} salts: kept ${result.address}. Retry again, or check the roster.`
}

type EnvList = {
    environmentId: string
    variables: { key: string; isSecret: boolean; value: string | null }[]
}

/**
 * `env set KEY=VALUE...` on one environment.
 *
 * The API replaces the whole layer and masks secret values, so a layer that
 * contains a secret CANNOT be reconstructed safely. Refusing is the only
 * lossless choice until a per-key endpoint exists.
 */
export async function setEnv(
    projectId: string,
    environmentId: string,
    pairs: readonly string[]
): Promise<string> {
    const credentials = await requireCredentials()
    const current = await request<EnvList>(
        credentials,
        `/projects/${encodeURIComponent(projectId)}/environments/${encodeURIComponent(environmentId)}/variables`
    )
    if (current.variables.some((variable) => variable.isSecret)) {
        throw new Error(
            'This environment has secret variables; the API masks them, so replacing the layer would delete the secrets. Set them in the UI.'
        )
    }
    const layer = new Map<string, string>()
    for (const variable of current.variables) {
        if (variable.value !== null) layer.set(variable.key, variable.value)
    }
    for (const pair of pairs) {
        const index = pair.indexOf('=')
        if (index <= 0)
            throw new Error(`Expected KEY=VALUE, received "${pair}"`)
        layer.set(pair.slice(0, index), pair.slice(index + 1))
    }
    await request(
        credentials,
        `/projects/${encodeURIComponent(projectId)}/environments/${encodeURIComponent(environmentId)}/variables`,
        {
            method: 'PUT',
            body: {
                variables: [...layer.entries()].map(([key, value]) => ({
                    key,
                    value,
                    isSecret: false,
                })),
            },
        }
    )
    return `Set ${String(pairs.length)} variable(s)`
}

type TerminalOpen = { sessionId: string }

/**
 * Run one command in a container through the terminal session, printing its
 * output. The session is the public API's exec primitive; there is no
 * one-shot endpoint, so this closes the session when the stream ends.
 */
export async function exec(
    containerId: string,
    command: readonly string[],
    timeoutMs = 30_000
): Promise<string> {
    const credentials = await requireCredentials()
    const opened = await request<TerminalOpen>(credentials, '/terminal/open', {
        method: 'POST',
        body: { containerId, shell: 'sh' },
    })
    await request(credentials, '/terminal/input', {
        method: 'POST',
        body: { sessionId: opened.sessionId, input: `${command.join(' ')}\n` },
    })

    const base = credentials.apiUrl.replace(/\/+$/, '')
    const headers: Record<string, string> = { accept: 'text/event-stream' }
    if (credentials.token !== undefined)
        headers.authorization = `Bearer ${credentials.token}`
    if (credentials.cookie !== undefined) headers.cookie = credentials.cookie

    const controller = new AbortController()
    const timer = setTimeout(() => {
        controller.abort()
    }, timeoutMs)
    const chunks: string[] = []
    try {
        const response = await fetch(
            `${base}/terminal/stream?sessionId=${encodeURIComponent(opened.sessionId)}`,
            { headers, signal: controller.signal }
        )
        if (!response.ok) {
            throw new Error(
                `The terminal stream refused: ${String(response.status)}`
            )
        }
        const reader = response.body?.getReader()
        if (reader === undefined) return ''
        const decoder = new TextDecoder()
        let buffer = ''
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const events = buffer.split('\n\n')
            buffer = events.pop() ?? ''
            for (const event of events) {
                const data = event
                    .split('\n')
                    .filter((line) => line.startsWith('data:'))
                    .map((line) => line.slice(5).trim())
                    .join('')
                if (data.length === 0) continue
                try {
                    const parsed = JSON.parse(data) as {
                        type?: string
                        data?: string
                    }
                    if (parsed.type === 'output' && parsed.data !== undefined) {
                        chunks.push(parsed.data)
                    }
                } catch {
                    // A malformed frame is not a reason to lose the output we have.
                }
            }
        }
    } catch {
        // A timeout returns what arrived; the exit code is reported by the caller.
    } finally {
        clearTimeout(timer)
        await request(credentials, '/terminal/close', {
            method: 'POST',
            body: { sessionId: opened.sessionId },
        }).catch(() => undefined)
    }
    return chunks.join('')
}

/** What a join token would admit, as the public API answers it. */
export type AdmissionPreview = {
    readonly kind: 'node' | 'operator'
    readonly scope: readonly string[]
    /** Epoch ms. */
    readonly expiresAt: number
    readonly issuer: string
}

export type Admission = Omit<AdmissionPreview, 'expiresAt'> & {
    readonly nodeId: string
    /** Epoch ms; null on a node admission, which never expires. */
    readonly expiresAt: number | null
}

export type AdmissionEvent = {
    readonly at: number
    readonly action: 'issue' | 'redeem' | 'expire' | 'revoke'
    readonly subject: string
    readonly actor: string
}

const remaining = (expiresAt: number): string => {
    const ms = expiresAt - Date.now()
    if (ms <= 0) return 'expired'
    const hours = Math.floor(ms / 3_600_000)
    const minutes = Math.floor((ms % 3_600_000) / 60_000)
    return hours > 0
        ? `${String(hours)}h ${String(minutes)}m`
        : `${String(minutes)}m`
}

export function formatAdmission(admission: AdmissionPreview): string {
    const scope =
        admission.scope.length === 0 ? 'unscoped' : admission.scope.join(', ')
    return `${admission.kind} (${scope}) expires ${new Date(admission.expiresAt).toISOString()} — ${remaining(admission.expiresAt)} left`
}

/**
 * `mesh connect <token>`: what the invite grants, before the laptop tries to build a tunnel.
 *
 * The token is presented to the public API, which asks its own agent; nothing is consumed, so a mistyped invite is a
 * refusal rather than a spent grant. The admission is written to `mesh.json` for the userspace WireGuard sidecar: this
 * command does not bring the interface up on its own.
 */
export async function meshConnect(
    token: string,
    options: { apiUrl?: string; profilePath?: string } = {}
): Promise<string> {
    const apiUrl = options.apiUrl ?? apiBase(null)
    const described = await publicRequest<{
        admission: AdmissionPreview | null
        address: string | null
    }>(apiUrl, '/mesh/admissions/describe', {
        method: 'POST',
        body: { token },
    })
    if (described.admission === null) {
        throw new Error(
            'This invite is not valid for that deployment — it may have expired, been revoked or been mistyped.'
        )
    }
    if (described.admission.expiresAt <= Date.now()) {
        throw new Error('This invite has expired.')
    }
    const profile = {
        apiUrl,
        address: described.address,
        admission: described.admission,
        connectedAt: new Date().toISOString(),
    }
    const path = options.profilePath ?? meshProfilePath()
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFile(path, `${JSON.stringify(profile, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
    })
    await chmod(path, 0o600)
    return [
        `Admitted: ${formatAdmission(described.admission)}`,
        described.address === null
            ? 'No agent address in the invite; ask the operator for one.'
            : `Agent: ${described.address}`,
        `Wrote ${path}. Start the userspace WireGuard sidecar against it (it is not started by this command).`,
    ].join('\n')
}

/** Issues an operator admission: a time-boxed, scoped guest. Defaults to four hours on the private lane. */
export async function meshIssueAdmission(options: {
    ttlMs?: number
    scope?: readonly string[]
    nodeId?: string
}): Promise<string> {
    const credentials = await requireCredentials()
    const issued = await request<{ token: string; expiresAt: number }>(
        credentials,
        '/mesh/admissions/issue',
        {
            method: 'POST',
            body: {
                ttlMs: options.ttlMs ?? 4 * 60 * 60 * 1000,
                scope: options.scope ?? [],
                nodeId: options.nodeId,
            },
        }
    )
    return [
        `Admission token (shown once): ${issued.token}`,
        `Expires ${new Date(issued.expiresAt).toISOString()} — ${remaining(issued.expiresAt)} left`,
        'Hand it to the guest; they run `deployer mesh connect <token>`.',
    ].join('\n')
}

/** Every admission the operator's node knows of, and its admissions audit. */
export async function meshListAdmissions(): Promise<string> {
    const credentials = await requireCredentials()
    const listed = await request<{
        admissions: Admission[]
        events: AdmissionEvent[]
    }>(credentials, '/mesh/admissions')
    if (listed.admissions.length === 0) return 'No admissions.'
    const rows = listed.admissions.map(
        (admission) =>
            `${admission.nodeId}  ${admission.kind}  ${admission.scope.join(',') || '-'}  ${
                admission.expiresAt === null
                    ? 'never'
                    : new Date(admission.expiresAt).toISOString()
            }`
    )
    const trail = listed.events.map(
        (event) =>
            `${new Date(event.at).toISOString()}  ${event.action}  ${event.subject}  by ${event.actor}`
    )
    return [...rows, '', 'Audit:', ...trail].join('\n')
}

/** Ends an admission now. The member is blocked swarm-wide, not merely dropped here. */
export async function meshRevokeAdmission(nodeId: string): Promise<string> {
    const credentials = await requireCredentials()
    const result = await request<{ blocked: string[] }>(
        credentials,
        '/mesh/admissions/revoke',
        { method: 'POST', body: { nodeId } }
    )
    return `Revoked ${nodeId}. Blocked now: ${result.blocked.length === 0 ? 'none' : result.blocked.join(', ')}`
}
