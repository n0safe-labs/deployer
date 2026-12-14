import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import { nonEmptyString } from '@n0safe-labs/type-guards'

import { DEFAULT_ORCHESTRATOR_URL } from '../../runtime/config/config'

import type {
    DeployerEnvironment,
    LocalStack,
} from '../../runtime/config/config'

/** The tracked production Compose project the CLI owns. */
export const COMPOSE_PROD_FILE = 'infra/docker/compose/docker-compose.prod.yml'

/** The dev stack is not owned by the CLI; it is only attached/probed. */
export const COMPOSE_DEV_FILE =
    'infra/docker/compose/docker-compose.services.dev.yml'

export const DEFAULT_PROJECT_NAME = 'nextjs-nestjs'
export const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:3010'
export const DEFAULT_ORCHESTRATOR_PORT = 3100

export type LifecycleSettings = {
    readonly startTimeoutMs: number
    readonly stopTimeoutMs: number
    readonly upgradeTimeoutMs: number
    readonly composeTimeoutMs: number
    readonly backupTimeoutMs: number
    readonly healthPollMs: number
}

function integer(
    value: string | undefined,
    fallback: number,
    minimum: number
): number {
    if (value === undefined) return fallback
    const parsed = Number(value)
    return Number.isInteger(parsed) && parsed >= minimum ? parsed : fallback
}

export function lifecycleSettings(env: NodeJS.ProcessEnv): LifecycleSettings {
    return {
        startTimeoutMs: integer(env.DEPLOYER_START_TIMEOUT_MS, 300_000, 1_000),
        stopTimeoutMs: integer(env.DEPLOYER_STOP_TIMEOUT_MS, 120_000, 1_000),
        upgradeTimeoutMs: integer(
            env.DEPLOYER_UPGRADE_TIMEOUT_MS,
            900_000,
            1_000
        ),
        composeTimeoutMs: integer(
            env.DEPLOYER_COMPOSE_TIMEOUT_MS,
            600_000,
            1_000
        ),
        backupTimeoutMs: integer(
            env.DEPLOYER_BACKUP_TIMEOUT_MS,
            900_000,
            1_000
        ),
        healthPollMs: integer(env.DEPLOYER_HEALTH_POLL_MS, 2_000, 100),
    }
}

/**
 * The repository root. The CLI may run from the checkout, from the installed
 * binary or from a service directory, so the search starts at the caller's cwd
 * and at this source file, then walks upward for the tracked prod Compose file.
 */
export function resolveProductRoot(
    input: {
        readonly cwd?: string
        readonly env?: NodeJS.ProcessEnv
    } = {}
): string {
    const env = input.env ?? {}
    const configured = env.DEPLOYER_PRODUCT_DIR?.trim()
    if (configured !== undefined && configured.length > 0) {
        return isAbsolute(configured)
            ? configured
            : resolve(input.cwd ?? process.cwd(), configured)
    }

    const starts = [input.cwd ?? process.cwd(), import.meta.dir]
    for (const start of starts) {
        let current = resolve(start)
        for (let depth = 0; depth < 8; depth += 1) {
            if (existsSync(join(current, COMPOSE_PROD_FILE))) return current
            const parent = dirname(current)
            if (parent === current) break
            current = parent
        }
    }

    return input.cwd ?? process.cwd()
}

export function readDotEnvValue(path: string, key: string): string | undefined {
    if (!existsSync(path)) return undefined
    try {
        const lines = readFileSync(path, 'utf8').split(/\r?\n/)
        for (const line of lines) {
            const trimmed = line.trim()
            if (trimmed.length === 0 || trimmed.startsWith('#')) continue
            const separator = trimmed.indexOf('=')
            if (separator === -1) continue
            if (trimmed.slice(0, separator).trim() !== key) continue
            const value = trimmed
                .slice(separator + 1)
                .trim()
                .replace(/^['"]|['"]$/g, '')
            return value.length > 0 ? value : undefined
        }
    } catch {
        return undefined
    }
    return undefined
}

export type ComposeSettings = {
    readonly productRoot: string
    readonly composeFile: string
    readonly envFile: string
    readonly projectName: string
    readonly stateDir: string
    readonly overridePath: string
    readonly managed: boolean
    readonly orchestratorUrl: string
    readonly orchestratorPort: number
    readonly socketPath: string | undefined
}

export function resolveComposeSettings(input: {
    readonly env: NodeJS.ProcessEnv
    readonly productRoot: string
    readonly stateDir: string
    readonly localStack: LocalStack | undefined
    readonly orchestratorUrl: string
}): ComposeSettings {
    const env = input.env
    const configuredFile = env.DEPLOYER_COMPOSE_FILE?.trim()
    const composeFile =
        configuredFile === undefined || configuredFile.length === 0
            ? join(
                  input.productRoot,
                  input.localStack === 'compose-dev'
                      ? COMPOSE_DEV_FILE
                      : COMPOSE_PROD_FILE
              )
            : isAbsolute(configuredFile)
              ? configuredFile
              : resolve(input.productRoot, configuredFile)

    const configuredEnvFile = env.DEPLOYER_ENV_FILE?.trim()
    const envFile =
        configuredEnvFile === undefined || configuredEnvFile.length === 0
            ? join(input.productRoot, '.env')
            : isAbsolute(configuredEnvFile)
              ? configuredEnvFile
              : resolve(input.productRoot, configuredEnvFile)

    const projectName =
        nonEmpty(env.DEPLOYER_COMPOSE_PROJECT) ??
        nonEmpty(env.COMPOSE_PROJECT_NAME) ??
        readDotEnvValue(envFile, 'COMPOSE_PROJECT_NAME') ??
        DEFAULT_PROJECT_NAME

    const socketPath = nonEmpty(env.DEPLOYER_ORCHESTRATOR_SOCKET)
    const managedByEnv = !['0', 'false', 'no', 'off'].includes(
        (env.DEPLOYER_MANAGE_COMPOSE ?? 'true').toLowerCase()
    )
    const managed =
        managedByEnv &&
        input.localStack !== 'compose-dev' &&
        input.localStack !== 'native'

    return {
        productRoot: input.productRoot,
        composeFile,
        envFile,
        projectName,
        stateDir: input.stateDir,
        overridePath: join(input.stateDir, 'compose.override.yml'),
        managed,
        orchestratorUrl: input.orchestratorUrl,
        orchestratorPort: orchestratorPortOf(input.orchestratorUrl, env),
        socketPath,
    }
}

export function orchestratorPortOf(
    orchestratorUrl: string,
    env: NodeJS.ProcessEnv
): number {
    const configured = env.DEPLOYER_ORCHESTRATOR_PORT
    if (configured !== undefined) {
        const parsed = Number(configured)
        if (Number.isInteger(parsed) && parsed > 0) return parsed
    }
    try {
        const url = new URL(orchestratorUrl)
        if (url.port.length > 0) return Number(url.port)
    } catch {
        // Fall through to the documented default.
    }
    return DEFAULT_ORCHESTRATOR_PORT
}

/** The transport the CLI host itself uses: loopback or a mounted Unix socket. */
export function needsLoopbackOverride(settings: ComposeSettings): boolean {
    if (settings.socketPath !== undefined) return true
    if (settings.orchestratorUrl === DEFAULT_ORCHESTRATOR_URL) return true
    try {
        const url = new URL(settings.orchestratorUrl)
        return (
            (url.hostname === '127.0.0.1' ||
                url.hostname === 'localhost' ||
                url.hostname === '::1' ||
                url.hostname === '[::1]') &&
            url.port === String(settings.orchestratorPort)
        )
    } catch {
        return false
    }
}

/** `DEPLOYER_CONTROL_TOKEN` env wins over the configured/default `0600` file. */
export function resolveControlToken(
    env: NodeJS.ProcessEnv,
    stateDir: string
): string | undefined {
    const fromEnv = nonEmpty(env.DEPLOYER_CONTROL_TOKEN)
    if (fromEnv !== undefined) return fromEnv

    const path =
        nonEmpty(env.DEPLOYER_CONTROL_TOKEN_FILE) ??
        join(stateDir, 'control-token')
    try {
        const value = readFileSync(path, 'utf8').trim()
        return value.length === 0 ? undefined : value
    } catch {
        return undefined
    }
}

export function resolveBridgeUrl(env: NodeJS.ProcessEnv): string {
    const explicit = nonEmpty(env.DEPLOYER_BRIDGE_URL)
    if (explicit !== undefined) return withHttp(explicit)

    const bind = nonEmpty(env.DEPLOYER_SESSION_BIND) ?? '127.0.0.1:3010'
    return withHttp(bind)
}

export function resolveSetupContractUrl(
    env: NodeJS.ProcessEnv,
    orchestratorUrl: string
): string {
    return (
        nonEmpty(env.DEPLOYER_SETUP_CONTRACT_URL) ??
        nonEmpty(env.DEPLOYER_SETUP_SESSION_URL) ??
        orchestratorUrl
    ).replace(/\/+$/, '')
}

export function resolveBackupDir(
    env: NodeJS.ProcessEnv,
    productRoot: string
): string {
    const configured = nonEmpty(env.DEPLOYER_BACKUP_DIR)
    if (configured === undefined) return join(productRoot, 'backups')
    return isAbsolute(configured)
        ? configured
        : resolve(productRoot, configured)
}

export function backupScriptPath(productRoot: string): string {
    return join(productRoot, 'scripts', 'backup.sh')
}

/** `$XDG_STATE_HOME/deployer`, else `~/.local/state/deployer`; root uses `/var/lib/deployer/cli`. */
export function defaultStateDirectory(env: NodeJS.ProcessEnv): string {
    const configured = nonEmpty(env.DEPLOYER_STATE_DIR)
    if (configured !== undefined) return configured
    const xdg = nonEmpty(env.XDG_STATE_HOME)
    const base =
        xdg !== undefined && xdg.length > 0
            ? xdg
            : join(homedir(), '.local', 'state')
    return process.getuid?.() === 0
        ? '/var/lib/deployer/cli'
        : join(base, 'deployer')
}

export function environmentLabel(environment: DeployerEnvironment): string {
    return environment === 'local' ? 'local' : 'production'
}

function withHttp(value: string): string {
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
        ? value.replace(/\/+$/, '')
        : `http://${value}`.replace(/\/+$/, '')
}

const nonEmpty = (value: string | undefined): string | undefined =>
    nonEmptyString(value) ?? undefined
