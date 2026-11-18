/**
 * Support fixtures: the real external services a journey needs.
 *
 * `ensureSupport()` brings up `playwright/support/docker-compose.e2e.yml` and
 * the two host processes (DNS authority, webhook sink). It is idempotent — a
 * developer who already started them is not disturbed — and it is the only
 * place a spec touches Docker.
 *
 * Everything the specs then do with Gitea/Mailpit is a real API call to a real
 * server, because that is what the platform under test would see.
 */
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { HOST_ADDRESS, SUPPORT_SERVICES, waitForHealth } from './stack'

/**
 * Repo root. The harness is always run from the repo root (the README's command
 * does), and `cwd` works in both the CJS and ESM loaders Playwright may pick —
 * `import.meta` is not available when `apps/web/package.json` has no
 * `"type": "module"`.
 */
export const REPO_ROOT = process.cwd()

/* eslint-disable turbo/no-undeclared-env-vars -- harness inputs */
const { E2E_SKIP_SUPPORT, E2E_SUPPORT_COMPOSE } = process.env
/* eslint-enable turbo/no-undeclared-env-vars */

export const SUPPORT_COMPOSE =
    E2E_SUPPORT_COMPOSE ??
    join(REPO_ROOT, 'playwright/support/docker-compose.e2e.yml')

function compose(args: string[]): void {
    execFileSync('docker', ['compose', '-f', SUPPORT_COMPOSE, ...args], {
        stdio: 'inherit',
        cwd: REPO_ROOT,
    })
}

let supportReady = false

export async function ensureSupport(): Promise<void> {
    if (supportReady) return
    if (E2E_SKIP_SUPPORT === '1') {
        // The caller asked to use services it started itself; prove they answer.
        await checkSupport()
        supportReady = true
        return
    }
    if (!existsSync(SUPPORT_COMPOSE)) {
        throw new Error(`support compose is missing: ${SUPPORT_COMPOSE}`)
    }
    compose(['up', '-d', '--wait'])
    await ensureProcess(
        'dns-server',
        join(REPO_ROOT, 'playwright/support/dns-server.ts'),
        [`${SUPPORT_SERVICES.dnsControl}/health`],
        ['--zone', '/tmp/deployer-e2e-zone.json']
    )
    await ensureProcess(
        'webhook-sink',
        join(REPO_ROOT, 'playwright/support/webhook-sink.ts'),
        [`http://127.0.0.1:9099/health`],
        []
    )
    await checkSupport()
    supportReady = true
}

async function checkSupport(): Promise<void> {
    await waitForHealth(`${SUPPORT_SERVICES.gitea}/api/healthz`, {
        timeoutMs: 120_000,
    })
    await waitForHealth(`${SUPPORT_SERVICES.mailpit}/api/v1/info`)
    for (const url of [
        `${SUPPORT_SERVICES.dnsControl}/health`,
        'http://127.0.0.1:9099/health',
    ]) {
        await waitForHealth(url)
    }
}

/** Start a host-side bun process once; reuse one that is already answering. */
async function ensureProcess(
    _name: string,
    script: string,
    healthURLs: string[],
    args: string[]
): Promise<void> {
    try {
        await Promise.all(
            healthURLs.map((url) => waitForHealth(url, { timeoutMs: 500 }))
        )
        return
    } catch {
        // Not up yet — fall through and start it.
    }
    const child = spawn('bun', [script, ...args], {
        cwd: REPO_ROOT,
        detached: true,
        stdio: 'ignore',
    })
    child.unref()
    await Promise.all(
        healthURLs.map((url) => waitForHealth(url, { timeoutMs: 15_000 }))
    )
}

/* ── Gitea ─────────────────────────────────────────────────────────────── */

export interface GiteaRepo {
    owner: string
    name: string
    /** Clone URL the platform's runtime service can reach. */
    cloneUrl: string
    htmlUrl: string
}

const GITEA_USER = 'e2e'
const GITEA_PASSWORD = 'e2e-gitea-password'
const GITEA_EMAIL = 'e2e@example.test'

function basicAuth(): string {
    return `Basic ${Buffer.from(`${GITEA_USER}:${GITEA_PASSWORD}`).toString('base64')}`
}

async function gitea<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers)
    if (!headers.has('authorization')) headers.set('authorization', basicAuth())
    if (init.body !== undefined && !headers.has('content-type')) {
        headers.set('content-type', 'application/json')
    }
    const response = await fetch(`${SUPPORT_SERVICES.gitea}/api/v1${path}`, {
        ...init,
        headers,
    })
    if (!response.ok) {
        throw new Error(
            `gitea ${init.method ?? 'GET'} ${path} -> HTTP ${String(response.status)} ${await response.text()}`
        )
    }
    return (await response.json()) as T
}

/** Create the fixture user and a repo with one Dockerfile + page, once. */
export async function ensureGiteaRepo(
    name = 'hello',
    files: Record<string, string> = defaultFixtureFiles()
): Promise<GiteaRepo> {
    await ensureSupport()
    // Gitea has no public sign-up API endpoint; the image ships the CLI, and it
    // is idempotent enough to run every time (a duplicate exits non-zero).
    try {
        execFileSync(
            'docker',
            [
                'exec',
                '-u',
                'git',
                'deployer-e2e-gitea',
                'gitea',
                'admin',
                'user',
                'create',
                '--username',
                GITEA_USER,
                '--password',
                GITEA_PASSWORD,
                '--email',
                GITEA_EMAIL,
                '--admin',
                '--must-change-password=false',
            ],
            { stdio: 'pipe' }
        )
    } catch (error) {
        const message = String((error as { stderr?: Buffer }).stderr ?? error)
        if (!/already exists|must be unique/i.test(message)) throw error
    }

    const repoPath = `/repos/${GITEA_USER}/${name}`
    const existing = await fetch(
        `${SUPPORT_SERVICES.gitea}/api/v1${repoPath}`,
        { headers: { authorization: basicAuth() } }
    )
    if (existing.status === 404) {
        await gitea('/user/repos', {
            method: 'POST',
            body: JSON.stringify({
                name,
                private: false,
                auto_init: true,
                default_branch: 'main',
            }),
        })
    }

    for (const [path, content] of Object.entries(files)) {
        await putFile(name, path, content)
    }

    return {
        owner: GITEA_USER,
        name,
        cloneUrl: `${SUPPORT_SERVICES.gitea}/${GITEA_USER}/${name}.git`,
        htmlUrl: `${SUPPORT_SERVICES.gitea}/${GITEA_USER}/${name}`,
    }
}

/** Create or replace one file (each call is one commit — that is how J2 pushes). */
export async function putFile(
    repo: string,
    path: string,
    content: string,
    message = `e2e: write ${path}`
): Promise<void> {
    const repoPath = `/repos/${GITEA_USER}/${repo}/contents/${path}`
    const current = await fetch(`${SUPPORT_SERVICES.gitea}/api/v1${repoPath}`, {
        headers: { authorization: basicAuth() },
    })
    const sha =
        current.status === 200
            ? ((await current.json()) as { sha: string }).sha
            : undefined
    await gitea(repoPath, {
        method: current.status === 200 ? 'PUT' : 'POST',
        body: JSON.stringify({
            content: Buffer.from(content, 'utf8').toString('base64'),
            message,
            branch: 'main',
            ...(sha === undefined ? {} : { sha }),
        }),
    })
}

/** A small real app: a Dockerfile that serves one file from nginx. */
export function defaultFixtureFiles(body = 'v1'): Record<string, string> {
    return {
        Dockerfile: [
            'FROM nginx:alpine',
            'COPY index.html /usr/share/nginx/html/index.html',
            'COPY health /usr/share/nginx/html/health',
            'EXPOSE 80',
        ].join('\n'),
        'index.html': `<html><body>hello ${body}</body></html>\n`,
        health: 'ok\n',
    }
}

export async function createGiteaHook(
    repo: string,
    target: string,
    secret: string
): Promise<void> {
    await gitea(`/repos/${GITEA_USER}/${repo}/hooks`, {
        method: 'POST',
        body: JSON.stringify({
            type: 'gitea',
            active: true,
            config: {
                url: target,
                content_type: 'json',
                secret,
            },
            events: ['push', 'pull_request'],
        }),
    })
}

/* ── Mailpit ───────────────────────────────────────────────────────────── */

export interface MailpitMessage {
    ID: string
    To: { Address: string }[]
    Subject: string
    Snippet: string
}

export async function mailpitMessages(): Promise<MailpitMessage[]> {
    const response = await fetch(`${SUPPORT_SERVICES.mailpit}/api/v1/messages`)
    const body = (await response.json()) as { messages?: MailpitMessage[] }
    return body.messages ?? []
}

export async function clearMailpit(): Promise<void> {
    await fetch(`${SUPPORT_SERVICES.mailpit}/api/v1/messages`, {
        method: 'DELETE',
    })
}

export async function mailpitBody(id: string): Promise<string> {
    const response = await fetch(
        `${SUPPORT_SERVICES.mailpit}/api/v1/message/${id}`
    )
    const body = (await response.json()) as { HTML?: string; Text?: string }
    return body.HTML ?? body.Text ?? ''
}

/* ── Webhook sink ──────────────────────────────────────────────────────── */

export interface SinkDelivery {
    method: string
    path: string
    headers: Record<string, string | string[] | undefined>
    body: string
    receivedAt: string
}

export async function sinkDeliveries(): Promise<SinkDelivery[]> {
    const response = await fetch('http://127.0.0.1:9099/deliveries')
    return (await response.json()) as SinkDelivery[]
}

export async function clearSink(): Promise<void> {
    await fetch('http://127.0.0.1:9099/deliveries', { method: 'DELETE' })
}

/* ── DNS authority ─────────────────────────────────────────────────────── */

export async function setDnsRecord(
    name: string,
    type: 'A' | 'TXT',
    values: string[]
): Promise<void> {
    const response = await fetch(`${SUPPORT_SERVICES.dnsControl}/zone`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, type, values }),
    })
    if (!response.ok) {
        throw new Error(
            `dns control POST /zone -> HTTP ${String(response.status)}`
        )
    }
}

export async function clearDns(): Promise<void> {
    await fetch(`${SUPPORT_SERVICES.dnsControl}/zone`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
    }).catch(() => undefined)
}

export function hostAddress(): string {
    return HOST_ADDRESS
}

export function supportDir(): string {
    return dirname(SUPPORT_COMPOSE)
}
