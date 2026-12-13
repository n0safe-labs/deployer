import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

import { Context, Effect } from 'effect'

import { CliError } from '../../runtime/output-errors/errors'

import {
    backupScriptPath,
    resolveBackupDir,
    type ComposeSettings,
} from '../state/project-paths'

export type BackupRecord = {
    readonly id: string
    readonly path: string
    readonly project: string
    readonly createdAt: string
}

export type BackupGateShape = {
    /** Whether the repository's verified-backup script is present. */
    readonly available: () => boolean
    /** Runs `scripts/backup.sh` and verifies it produced a restorable snapshot. */
    readonly run: (input?: {
        readonly label?: string
    }) => Effect.Effect<BackupRecord, CliError>
}

export type BackupGateOptions = ComposeSettings & {
    readonly env: NodeJS.ProcessEnv
    readonly timeoutMs: number
}

type CommandOutput = {
    readonly code: number
    readonly stdout: string
    readonly stderr: string
}

const MAX_CAPTURE = 200_000

function runProcess(
    command: string,
    args: readonly string[],
    options: {
        readonly cwd: string
        readonly env: NodeJS.ProcessEnv
        readonly timeoutMs: number
    }
): Promise<CommandOutput> {
    return new Promise((resolvePromise, reject) => {
        let stdout = ''
        let stderr = ''
        let settled = false
        const child = spawn(command, [...args], {
            cwd: options.cwd,
            env: options.env,
            stdio: ['ignore', 'pipe', 'pipe'],
            signal: AbortSignal.timeout(options.timeoutMs),
        })
        child.stdout.setEncoding('utf8')
        child.stderr.setEncoding('utf8')
        child.stdout.on('data', (chunk: string) => {
            if (stdout.length < MAX_CAPTURE) stdout += chunk
        })
        child.stderr.on('data', (chunk: string) => {
            if (stderr.length < MAX_CAPTURE) stderr += chunk
        })
        const finish = (result: CommandOutput): void => {
            if (settled) return
            settled = true
            resolvePromise(result)
        }
        child.on('error', (error) => {
            if (settled) return
            settled = true
            reject(error)
        })
        child.on('close', (code) => {
            finish({ code: code ?? -1, stdout, stderr })
        })
    })
}

function stripAnsi(value: string): string {
    // eslint-disable-next-line no-control-regex
    return value.replace(/\u001b\[[0-9;]*m/g, '')
}

/**
 * The upgrade backup gate.
 *
 * `scripts/backup.sh` is the repository's only verified snapshot provider: it
 * runs the logical Postgres dump, the platform volumes and its own
 * `restore.sh --verify-only` check. This service never invents a backup; when
 * the script is absent or fails, the upgrade stops before any image or service
 * changes.
 */
class BackupGateImpl implements BackupGateShape {
    constructor(private readonly options: BackupGateOptions) {}

    available(): boolean {
        return existsSync(backupScriptPath(this.options.productRoot))
    }

    run(
        input: { readonly label?: string } = {}
    ): Effect.Effect<BackupRecord, CliError> {
        return Effect.gen({ self: this }, function* () {
            const script = backupScriptPath(this.options.productRoot)
            if (!existsSync(script)) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'BACKUP_UNAVAILABLE',
                        exitCode: 5,
                        reason: `No verified backup provider at ${script}.`,
                        hint: 'Install the release checkout (which contains scripts/backup.sh) before running `deployer upgrade`. The upgrade refuses to change anything without a verified snapshot.',
                    })
                )
            }

            const outputDir = resolveBackupDir(
                this.options.env,
                this.options.productRoot
            )
            const label = sanitizeLabel(
                input.label ?? `pre-upgrade-${basename(outputDir)}`
            )
            const args = [
                script,
                '--project',
                this.options.projectName,
                '--out',
                outputDir,
                '--label',
                label,
            ]

            const output = yield* Effect.tryPromise({
                try: () =>
                    runProcess('bash', args, {
                        cwd: this.options.productRoot,
                        env: {
                            ...this.options.env,
                            COMPOSE_PROJECT_NAME: this.options.projectName,
                        },
                        timeoutMs: this.options.timeoutMs,
                    }),
                catch: (cause) =>
                    new CliError({
                        code: 'BACKUP_UNAVAILABLE',
                        exitCode: 5,
                        reason:
                            cause instanceof Error
                                ? `the backup script could not run: ${cause.message}`
                                : 'the backup script could not run',
                        cause,
                    }),
            })

            if (output.code !== 0) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'BACKUP_FAILED',
                        exitCode: 4,
                        reason: `The verified backup failed: ${lastLine(output.stderr) || lastLine(output.stdout) || `exit code ${String(output.code)}`}`,
                        hint: 'Nothing was upgraded. Fix the backup failure, then re-run `deployer upgrade`.',
                    })
                )
            }

            const snapshotPath =
                snapshotFromOutput(output.stdout) ??
                newestSnapshot(outputDir, label)
            if (snapshotPath === null) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'BACKUP_UNVERIFIED',
                        exitCode: 4,
                        reason: 'The backup script exited successfully but produced no snapshot directory.',
                    })
                )
            }
            if (
                !existsSync(join(snapshotPath, 'SHA256SUMS')) ||
                !existsSync(join(snapshotPath, 'manifest.env'))
            ) {
                return yield* Effect.fail(
                    new CliError({
                        code: 'BACKUP_UNVERIFIED',
                        exitCode: 4,
                        reason: `The snapshot at ${snapshotPath} has no manifest/checksums, so it cannot be the recovery point.`,
                    })
                )
            }

            return {
                id: basename(snapshotPath),
                path: snapshotPath,
                project: this.options.projectName,
                createdAt: new Date().toISOString(),
            }
        }).pipe(Effect.withSpan('cli.backup.run'))
    }
}

function sanitizeLabel(label: string): string {
    const cleaned = label.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80)
    return cleaned.length > 0 ? cleaned : 'pre-upgrade'
}

function lastLine(value: string): string {
    const lines = stripAnsi(value)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    return lines.at(-1) ?? ''
}

function snapshotFromOutput(stdout: string): string | null {
    const match = /^Snapshot\s+(.+)$/m.exec(stripAnsi(stdout))
    const path = match?.[1]?.trim()
    return path === undefined || path.length === 0 ? null : path
}

function newestSnapshot(outputDir: string, label: string): string | null {
    if (!existsSync(outputDir)) return null
    const candidates = readdirSync(outputDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name.includes(label))
        .map((entry) => join(outputDir, entry.name))
        .filter((path) => existsSync(join(path, 'SHA256SUMS')))
        .sort((left, right) => {
            const leftTime = statSync(left).mtimeMs
            const rightTime = statSync(right).mtimeMs
            return rightTime - leftTime
        })
    return candidates[0] ?? null
}

export class BackupGate extends Context.Service<BackupGate, BackupGateShape>()(
    'cli/BackupGate'
) {
    static readonly live = BackupGateImpl
}
