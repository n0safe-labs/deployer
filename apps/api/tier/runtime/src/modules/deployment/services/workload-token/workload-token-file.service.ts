import { randomUUID } from 'node:crypto'
import {
    chmod,
    chown,
    mkdir,
    readFile,
    rename,
    stat,
    unlink,
    writeFile,
} from 'node:fs/promises'
import { dirname } from 'node:path'

import { WORKLOAD_TOKEN_MOUNT_DIR } from '../../../runners/base/workload-runtime.guard'

import { WorkloadTokenFileError } from './workload-credential-lifecycle.errors'

export { workloadTokenHostDirectory } from '../../../runners/base/workload-runtime.guard'

export const WORKLOAD_TOKEN_FILE_DIR = WORKLOAD_TOKEN_MOUNT_DIR
export const DEFAULT_WORKLOAD_TOKEN_FILE_PATH = `${WORKLOAD_TOKEN_FILE_DIR}/token`
export const DEFAULT_WORKLOAD_TOKEN_PREVIOUS_FILE_PATH = `${WORKLOAD_TOKEN_FILE_DIR}/token.previous`
export const WORKLOAD_TOKEN_FILE_MODE = 0o400
export const WORKLOAD_TOKEN_METADATA_MODE = 0o600

export type WorkloadTokenFileMetadata = {
    readonly path: string
    readonly previousPath: string
    readonly mode: number
    readonly uid: number | null
    readonly gid: number | null
    readonly generation: number
    readonly previousGeneration: number | null
    readonly writtenAt: number
    readonly rotated: boolean
}

export type WorkloadTokenFileDeliveryPlan = {
    readonly env: Readonly<Record<string, string>>
    readonly mount: {
        readonly type: 'bind'
        readonly source: string
        readonly target: string
        readonly readOnly: true
    }
    readonly tokenFile: {
        readonly path: string
        readonly previousPath: string
        readonly mode: number
        readonly uid: number | null
        readonly gid: number | null
    }
}

/**
 * Compute the container delivery plan for a workload's runtime token.
 *
 * The token is delivered as a 0400 file under `/run/deployer-runtime-token`
 * (separate from the socket volume at `/run/deployer-runtime`) mounted from a
 * per-workload host directory; the SDK reads it from the env path on every
 * request. The plaintext token is NOT placed in `DEPLOYER_RUNTIME_TOKEN` when
 * this plan is used (the previous+current files cover the 72h rotation
 * overlap).
 */
export function planWorkloadTokenFileDelivery(input: {
    readonly sourceDir: string
    readonly uid?: number | null
    readonly gid?: number | null
    readonly includePrevious?: boolean
}): WorkloadTokenFileDeliveryPlan {
    const includePrevious = input.includePrevious ?? true
    const uid = input.uid ?? null
    const gid = input.gid ?? null
    return {
        env: {
            DEPLOYER_RUNTIME_TOKEN_FILE: DEFAULT_WORKLOAD_TOKEN_FILE_PATH,
            ...(includePrevious
                ? {
                      DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS:
                          DEFAULT_WORKLOAD_TOKEN_PREVIOUS_FILE_PATH,
                  }
                : {}),
        },
        mount: {
            type: 'bind',
            source: input.sourceDir,
            target: WORKLOAD_TOKEN_FILE_DIR,
            readOnly: true,
        },
        tokenFile: {
            path: DEFAULT_WORKLOAD_TOKEN_FILE_PATH,
            previousPath: DEFAULT_WORKLOAD_TOKEN_PREVIOUS_FILE_PATH,
            mode: WORKLOAD_TOKEN_FILE_MODE,
            uid,
            gid,
        },
    }
}

export type WriteWorkloadTokenFileInput = {
    readonly token: string
    readonly generation: number
    /** Preserve the old current token at `<path>.previous` for overlap. */
    readonly rotatePrevious?: boolean
    readonly uid?: number | null
    readonly gid?: number | null
}

export type ReadWorkloadTokenFileResult = {
    readonly token: string | null
    readonly previousToken: string | null
    readonly metadata: WorkloadTokenFileMetadata | null
}

/**
 * Real filesystem token-file writer.
 *
 * Writes `<root>/token` atomically (temp file + chmod 0400 + optional chown +
 * rename) and, on rotation, preserves the previous token at
 * `<root>/token.previous` (also 0400) while the old credential remains valid
 * inside its retirement overlap. A non-secret `<root>/token.metadata.json`
 * (0600) records mode/owner/generation/writtenAt; plaintext tokens are never
 * persisted in metadata. `read()` re-reads both files on demand.
 */
export class WorkloadTokenFileService {
    readonly path: string
    readonly previousPath: string
    readonly metadataPath: string

    constructor(
        private readonly options: {
            readonly path?: string
            readonly now?: () => number
        } = {}
    ) {
        this.path = options.path ?? DEFAULT_WORKLOAD_TOKEN_FILE_PATH
        this.previousPath = `${this.path}.previous`
        this.metadataPath = `${this.path}.metadata.json`
    }

    async write(
        input: WriteWorkloadTokenFileInput
    ): Promise<WorkloadTokenFileMetadata> {
        if (
            typeof input.token !== 'string' ||
            input.token.trim().length === 0 ||
            /[\r\n]/.test(input.token)
        ) {
            throw new WorkloadTokenFileError({
                operation: 'write',
                reason: 'the token must be a non-empty single-line string',
            })
        }
        if (!Number.isInteger(input.generation) || input.generation < 1) {
            throw new WorkloadTokenFileError({
                operation: 'write',
                reason: 'generation must be a positive integer',
            })
        }
        const directory = dirname(this.path)
        const rotatePrevious = input.rotatePrevious ?? true
        let rotated = false
        try {
            const previousMetadata = await this.readMetadata()
            await mkdir(directory, { recursive: true, mode: 0o700 })
            await chmod(directory, 0o700)
            if (rotatePrevious) {
                const existing = await this.readRaw(this.path)
                if (existing !== null && existing.length > 0) {
                    await this.writeAtomic(this.previousPath, existing, {
                        mode: WORKLOAD_TOKEN_FILE_MODE,
                        uid: input.uid ?? null,
                        gid: input.gid ?? null,
                    })
                    rotated = true
                }
            }
            await this.writeAtomic(this.path, input.token, {
                mode: WORKLOAD_TOKEN_FILE_MODE,
                uid: input.uid ?? null,
                gid: input.gid ?? null,
            })
            const statInfo = await stat(this.path)
            const metadata: WorkloadTokenFileMetadata = {
                path: this.path,
                previousPath: this.previousPath,
                mode: statInfo.mode & 0o777,
                uid: statInfo.uid,
                gid: statInfo.gid,
                generation: input.generation,
                previousGeneration: previousMetadata?.generation ?? null,
                writtenAt: this.options.now?.() ?? Date.now(),
                rotated,
            }
            await this.writeAtomic(
                this.metadataPath,
                JSON.stringify(metadata, null, 2),
                {
                    mode: WORKLOAD_TOKEN_METADATA_MODE,
                    uid: input.uid ?? null,
                    gid: input.gid ?? null,
                }
            )
            return metadata
        } catch (error) {
            if (error instanceof WorkloadTokenFileError) throw error
            throw new WorkloadTokenFileError({
                operation: 'write',
                reason:
                    error instanceof Error && error.message.length > 0
                        ? error.message
                        : 'filesystem write failed',
            })
        }
    }

    async read(): Promise<ReadWorkloadTokenFileResult> {
        try {
            const token = await this.readRaw(this.path)
            const previousToken = await this.readRaw(this.previousPath)
            const metadata = await this.readMetadata()
            return {
                token: token === null ? null : token.trim() || null,
                previousToken:
                    previousToken === null
                        ? null
                        : previousToken.trim() || null,
                metadata,
            }
        } catch (error) {
            if (error instanceof WorkloadTokenFileError) throw error
            throw new WorkloadTokenFileError({
                operation: 'read',
                reason:
                    error instanceof Error && error.message.length > 0
                        ? error.message
                        : 'filesystem read failed',
            })
        }
    }

    private async readRaw(filePath: string): Promise<string | null> {
        try {
            return await readFile(filePath, 'utf8')
        } catch (error) {
            if (
                typeof error === 'object' &&
                error !== null &&
                'code' in error &&
                error.code === 'ENOENT'
            ) {
                return null
            }
            throw error
        }
    }

    private async readMetadata(): Promise<WorkloadTokenFileMetadata | null> {
        const raw = await this.readRaw(this.metadataPath)
        if (raw === null) return null
        try {
            const parsed: unknown = JSON.parse(raw)
            if (
                typeof parsed === 'object' &&
                parsed !== null &&
                'path' in parsed &&
                typeof parsed.path === 'string' &&
                'generation' in parsed &&
                typeof parsed.generation === 'number'
            ) {
                return parsed as WorkloadTokenFileMetadata
            }
            return null
        } catch {
            return null
        }
    }

    private async writeAtomic(
        filePath: string,
        content: string,
        options: {
            readonly mode: number
            readonly uid: number | null
            readonly gid: number | null
        }
    ): Promise<void> {
        const temporary = `${filePath}.tmp-${randomUUID()}`
        try {
            await writeFile(temporary, content, {
                encoding: 'utf8',
                mode: options.mode,
                flag: 'wx',
            })
            await chmod(temporary, options.mode)
            if (options.uid !== null || options.gid !== null) {
                const current = await stat(temporary)
                const uid = options.uid ?? current.uid
                const gid = options.gid ?? current.gid
                if (uid !== current.uid || gid !== current.gid) {
                    await chown(temporary, uid, gid)
                }
            }
            await rename(temporary, filePath)
            await chmod(filePath, options.mode)
        } catch (error) {
            await unlink(temporary).catch(() => undefined)
            throw error
        }
    }
}
