import { randomBytes } from 'node:crypto'
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import z from 'zod/v4'

import { nonEmptyString } from '@n0safe-labs/type-guards'

import { DEFAULT_PROJECT_NAME } from '../state/project-paths'

/**
 * The persisted install record and the deployment env writer.
 *
 * `install.json` lives in the node's data directory and is written after every
 * step, so a crashed or interrupted install resumes from the same project, env
 * file and secrets instead of starting over (and never rotates a secret: a
 * changed `AUTH_SECRET` makes every sealed value unreadable).
 */

export const INSTALL_STATE_FILE = 'install.json'
export const INSTALL_STATE_VERSION = 1

export const INSTALL_STEP_IDS = [
    'preflight',
    'env',
    'compose-config',
    'start',
    'setup-health',
    'dashboard',
] as const

export type InstallStepId = (typeof INSTALL_STEP_IDS)[number]

export type InstallStepState =
    'pending' | 'in_progress' | 'done' | 'failed' | 'skipped'

export type InstallStepRecord = {
    readonly id: InstallStepId
    readonly state: InstallStepState
    readonly detail: string
    readonly startedAt?: string
    readonly finishedAt?: string
    /** A stable machine code for the failure (`INSTALL_HEALTH_TIMEOUT`, …). */
    readonly code?: string
}

export type InstallStateStatus = 'in_progress' | 'completed' | 'failed'

export type InstallState = {
    readonly version: typeof INSTALL_STATE_VERSION
    readonly status: InstallStateStatus
    readonly steps: readonly InstallStepRecord[]
    readonly startedAt: string
    readonly updatedAt: string
    readonly completedAt?: string
    readonly projectName: string
    readonly envFile: string
}

const STEP_LABELS: Record<InstallStepId, string> = {
    preflight: 'Host preflight',
    env: 'Deployment environment',
    'compose-config': 'Compose configuration',
    start: 'Start the platform',
    'setup-health': 'Setup health',
    dashboard: 'Dashboard health',
}

export function installStepLabel(id: InstallStepId): string {
    return STEP_LABELS[id]
}

const stepSchema = z.object({
    id: z.enum(INSTALL_STEP_IDS),
    state: z.enum(['pending', 'in_progress', 'done', 'failed', 'skipped']),
    detail: z.string(),
    startedAt: z.string().optional(),
    finishedAt: z.string().optional(),
    code: z.string().optional(),
})

const stateSchema = z.object({
    version: z.literal(INSTALL_STATE_VERSION),
    status: z.enum(['in_progress', 'completed', 'failed']),
    steps: z.array(stepSchema),
    startedAt: z.string(),
    updatedAt: z.string(),
    completedAt: z.string().optional(),
    projectName: z.string(),
    envFile: z.string(),
})

export function installStatePath(dataPath: string): string {
    return join(dataPath, INSTALL_STATE_FILE)
}

/** The install record, or null when there is none (or it is unreadable). */
export function readInstallState(dataPath: string): InstallState | null {
    const path = installStatePath(dataPath)
    if (!existsSync(path)) return null
    try {
        const parsed = stateSchema.safeParse(
            JSON.parse(readFileSync(path, 'utf8')) as unknown
        )
        return parsed.success ? parsed.data : null
    } catch {
        return null
    }
}

/**
 * Atomic write: a tmp file in the same directory, `0600`, then a rename, so a
 * crash leaves either the previous record or the new one — never half a JSON
 * document that would read as "no install" and re-run over a live stack.
 */
export function writeInstallState(dataPath: string, state: InstallState): void {
    const path = installStatePath(dataPath)
    const directory = dirname(path)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const tmp = `${path}.${String(process.pid)}.${randomBytes(6).toString('hex')}.tmp`
    try {
        writeFileSync(tmp, `${JSON.stringify(state, null, 4)}\n`, {
            encoding: 'utf8',
            mode: 0o600,
        })
        chmodSync(tmp, 0o600)
        renameSync(tmp, path)
    } catch (error) {
        rmSync(tmp, { force: true })
        throw error
    }
}

export function pendingInstallSteps(): InstallStepRecord[] {
    return INSTALL_STEP_IDS.map((id) => ({
        id,
        state: 'pending' as const,
        detail: 'not started',
    }))
}

export function beginInstallStep(
    steps: readonly InstallStepRecord[],
    id: InstallStepId,
    now: string,
    detail = 'running'
): InstallStepRecord[] {
    return steps.map((step) =>
        step.id === id
            ? {
                  id,
                  state: 'in_progress',
                  detail,
                  startedAt: now,
              }
            : step
    )
}

export function finishInstallStep(
    steps: readonly InstallStepRecord[],
    id: InstallStepId,
    state: 'done' | 'failed' | 'skipped',
    detail: string,
    now: string,
    code?: string
): InstallStepRecord[] {
    return steps.map((step) =>
        step.id === id
            ? {
                  ...step,
                  state,
                  detail,
                  startedAt: step.startedAt ?? now,
                  finishedAt: now,
                  ...(code === undefined ? {} : { code }),
              }
            : step
    )
}

// ── deployment env ─────────────────────────────────────────────────────────

export type InstallEnvKey =
    | 'COMPOSE_PROJECT_NAME'
    | 'AUTH_SECRET'
    | 'MANAGED_GLOBAL_DB_PASSWORD'
    | 'SETUP_CLAIM_TOKEN'
    | 'NODE_AGENT_RUNTIME_ENABLED'
    | 'NODE_AGENT_RUNTIME_SOCKET'
    | 'NODE_AGENT_RUNTIME_VOLUME'
    | 'NODE_AGENT_RUNTIME_TOKEN_PATH'
    | 'NODE_AGENT_SOCKET_UID'
    | 'NODE_AGENT_SOCKET_GID'

export type InstallEnvResult = {
    readonly envFile: string
    readonly projectName: string
    readonly written: readonly InstallEnvKey[]
    readonly claimToken: string
    readonly createdFile: boolean
}

export type InstallEnvInput = {
    readonly envFile: string
    /** `--project`; the explicit flag wins over every other source. */
    readonly requestedProject?: string
    readonly env: NodeJS.ProcessEnv
    /** Optional runtime-door env entries from `deployer install --runtime`. */
    readonly runtimeEnv?: Readonly<Record<string, string>> | undefined
}

/** A refused env file: a placeholder or short secret, or an unreadable file. */
export class InstallEnvError extends Error {
    constructor(
        readonly reason: string,
        readonly hint?: string
    ) {
        super(reason)
        this.name = 'InstallEnvError'
    }
}

/** The shortest `AUTH_SECRET` the platform accepts (same floor as install.sh). */
export const MIN_AUTH_SECRET_LENGTH = 32

/** The shortest claim token the setup app accepts. */
export const MIN_CLAIM_TOKEN_LENGTH = 16

const PLACEHOLDER_AUTH_SECRETS = new Set([
    'adminadmin',
    'admin',
    'fallback-auth-secret',
    'changeme',
    'change-me',
    'change_me',
    'deployer',
    'secret',
    'password',
    'replace-me',
    'your-secret-here',
])

function escapeKey(key: string): string {
    return key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function keyPattern(key: string): RegExp {
    return new RegExp(`^(?:export\\s+)?${escapeKey(key)}\\s*=`)
}

/** The last value for `key` in a dotenv document, without quotes. */
export function installEnvValue(text: string, key: string): string | undefined {
    const pattern = new RegExp(
        `^(?:export\\s+)?${escapeKey(key)}\\s*=\\s*(.*)$`
    )
    let found: string | undefined
    for (const line of text.split(/\r?\n/)) {
        const match = pattern.exec(line.trim())
        if (match === null) continue
        found = (match[1] ?? '').trim().replace(/^['"]|['"]$/g, '')
    }
    return found
}

export function installEnvHasKey(text: string, key: string): boolean {
    return text.split(/\r?\n/).some((line) => keyPattern(key).test(line.trim()))
}

const nonEmpty = (value: string | undefined): string | undefined =>
    nonEmptyString(value) ?? undefined

function generateAuthSecret(): string {
    // 48 random bytes → 64 base64 characters, well above the 32-char floor.
    return randomBytes(48).toString('base64')
}

function generatePassword(): string {
    return randomBytes(24).toString('base64')
}

function generateClaimToken(): string {
    // URL-safe: hex carries no character a claim query must escape.
    return randomBytes(24).toString('hex')
}

function validateAuthSecret(value: string, envFile: string): void {
    if (PLACEHOLDER_AUTH_SECRETS.has(value.toLowerCase())) {
        throw new InstallEnvError(
            `AUTH_SECRET in ${envFile} is a known placeholder.`,
            'Replace it with a real secret (`openssl rand -base64 48`) and re-run; the installer never rotates it for you.'
        )
    }
    if (value.length < MIN_AUTH_SECRET_LENGTH) {
        throw new InstallEnvError(
            `AUTH_SECRET in ${envFile} is ${String(value.length)} characters; the platform requires at least ${String(MIN_AUTH_SECRET_LENGTH)}.`,
            'Replace it with a strong value (`openssl rand -base64 48`) and re-run; the installer never rotates it for you.'
        )
    }
}

function validateClaimToken(value: string, envFile: string): void {
    if (value.length < MIN_CLAIM_TOKEN_LENGTH) {
        throw new InstallEnvError(
            `SETUP_CLAIM_TOKEN in ${envFile} is ${String(value.length)} characters; the setup app requires at least ${String(MIN_CLAIM_TOKEN_LENGTH)}.`,
            'Remove that line and re-run the installer to mint a new claim token.'
        )
    }
}

/**
 * Ensure the deployment env file holds the four required values.
 *
 * The file is created lazily (only when a key must be added), atomically, with
 * mode `0600`. An existing file is never rewritten: missing keys are appended
 * and every existing byte is kept, so a second install prints the SAME claim
 * URL and never invalidates sealed values.
 */
export function ensureInstallEnv(input: InstallEnvInput): InstallEnvResult {
    const envFile = input.envFile
    const existed = existsSync(envFile)
    let text = ''
    if (existed) {
        try {
            text = readFileSync(envFile, 'utf8')
        } catch (error) {
            throw new InstallEnvError(
                `${envFile} could not be read: ${error instanceof Error ? error.message : String(error)}`,
                'Fix its permissions (or point DEPLOYER_ENV_FILE at the deployment env file) and re-run.'
            )
        }
    }

    const existingAuth = installEnvValue(text, 'AUTH_SECRET')
    if (existingAuth !== undefined) validateAuthSecret(existingAuth, envFile)
    const existingClaim = installEnvValue(text, 'SETUP_CLAIM_TOKEN')
    if (existingClaim !== undefined) validateClaimToken(existingClaim, envFile)

    const existingProject = installEnvValue(text, 'COMPOSE_PROJECT_NAME')
    const envProject = nonEmpty(input.env.DEPLOYER_COMPOSE_PROJECT)
    const envCompose = nonEmpty(input.env.COMPOSE_PROJECT_NAME)
    const requestedProject = nonEmpty(input.requestedProject)
    // An existing value is never rewritten, and the process environment wins
    // over the file exactly as Compose resolves `--project-name`. `--project`
    // therefore names the project only when nothing else already does.
    const projectName =
        envProject ??
        envCompose ??
        existingProject ??
        requestedProject ??
        DEFAULT_PROJECT_NAME
    const writtenProject =
        requestedProject ?? envProject ?? envCompose ?? DEFAULT_PROJECT_NAME

    const additions: { readonly key: InstallEnvKey; readonly value: string }[] =
        []
    if (!installEnvHasKey(text, 'COMPOSE_PROJECT_NAME')) {
        additions.push({ key: 'COMPOSE_PROJECT_NAME', value: writtenProject })
    }
    if (!installEnvHasKey(text, 'AUTH_SECRET')) {
        additions.push({ key: 'AUTH_SECRET', value: generateAuthSecret() })
    }
    if (!installEnvHasKey(text, 'MANAGED_GLOBAL_DB_PASSWORD')) {
        additions.push({
            key: 'MANAGED_GLOBAL_DB_PASSWORD',
            value: generatePassword(),
        })
    }
    if (!installEnvHasKey(text, 'SETUP_CLAIM_TOKEN')) {
        additions.push({
            key: 'SETUP_CLAIM_TOKEN',
            value: generateClaimToken(),
        })
    }
    for (const [key, value] of Object.entries(input.runtimeEnv ?? {})) {
        if (!installEnvHasKey(text, key)) {
            additions.push({ key: key as InstallEnvKey, value })
        }
    }

    if (additions.length > 0) {
        let next = text
        if (next.length > 0 && !next.endsWith('\n')) next += '\n'
        for (const addition of additions) {
            next += `${addition.key}=${addition.value}\n`
        }
        writeEnvAtomically(envFile, next)
        text = next
    }

    const claimToken = installEnvValue(text, 'SETUP_CLAIM_TOKEN')
    if (claimToken === undefined) {
        throw new InstallEnvError(
            `${envFile} has no SETUP_CLAIM_TOKEN after the env step.`
        )
    }

    return {
        envFile,
        projectName,
        written: additions.map((addition) => addition.key),
        claimToken,
        createdFile: !existed && additions.length > 0,
    }
}

function writeEnvAtomically(envFile: string, content: string): void {
    mkdirSync(dirname(envFile), { recursive: true, mode: 0o700 })
    const tmp = `${envFile}.${String(process.pid)}.${randomBytes(6).toString('hex')}.tmp`
    try {
        writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 })
        chmodSync(tmp, 0o600)
        renameSync(tmp, envFile)
    } catch (error) {
        rmSync(tmp, { force: true })
        throw new InstallEnvError(
            `${envFile} could not be written: ${error instanceof Error ? error.message : String(error)}`,
            'Check that the install user can write the deployment directory and re-run.'
        )
    }
}
