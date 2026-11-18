import { request } from './api'
import { readCredentials, writeCredentials } from './credentials'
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
