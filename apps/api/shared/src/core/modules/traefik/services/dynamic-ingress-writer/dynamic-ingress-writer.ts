/**
 * Single coordinated atomic writer for dynamic Traefik configuration files.
 *
 * Every writer (managed publisher, setup handover, orchestrator) goes through
 * this module: a directory-scoped lock serializes read-compare-replace across
 * tasks and processes, identical content is a no-op (mtime untouched), and a
 * replacement lands through a unique temp file plus rename so Traefik's file
 * provider never reads a half-written document.
 *
 * Pure async functions only: callers own logging (the `owner` travels in the
 * input so their log lines name the writer).
 */

import { randomUUID } from 'node:crypto'
import {
    mkdir,
    open,
    readFile,
    rename,
    stat,
    unlink,
    writeFile,
    type FileHandle,
} from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const LOCK_FILE = '.traefik-config.lock'
const LOCK_TIMEOUT_MS = 5_000
const LOCK_STALE_MS = 30_000
const LOCK_RETRY_MIN_MS = 5
const LOCK_RETRY_JITTER_MS = 15

export type DynamicIngressWriteInput = {
    directory: string
    file: string
    contents: string
    owner: string
}

export type DynamicIngressWriteResult = { file: string; changed: boolean }

const errorCode = (error: unknown): string | undefined => {
    if (typeof error !== 'object' || error === null || !('code' in error))
        return undefined
    return typeof error.code === 'string' ? error.code : undefined
}

const isEnoent = (error: unknown) => errorCode(error) === 'ENOENT'
const isAlreadyExists = (error: unknown) => errorCode(error) === 'EEXIST'

async function acquireLock(lockPath: string): Promise<FileHandle> {
    const deadline = Date.now() + LOCK_TIMEOUT_MS
    for (;;) {
        try {
            return await open(lockPath, 'wx')
        } catch (error) {
            if (!isAlreadyExists(error)) throw error
            try {
                const info = await stat(lockPath)
                if (Date.now() - info.mtimeMs > LOCK_STALE_MS) {
                    await unlink(lockPath).catch(() => undefined)
                    continue
                }
            } catch (statError) {
                if (isEnoent(statError)) continue
                throw statError
            }
            if (Date.now() >= deadline) {
                throw new Error(
                    `Timed out waiting for dynamic ingress config lock: ${lockPath}`
                )
            }
            await delay(
                LOCK_RETRY_MIN_MS +
                    Math.floor(Math.random() * LOCK_RETRY_JITTER_MS)
            )
        }
    }
}

async function readIfPresent(file: string): Promise<Buffer | null> {
    try {
        return await readFile(file)
    } catch (error) {
        if (isEnoent(error)) return null
        throw error
    }
}

async function replaceAtomically(
    directory: string,
    file: string,
    targetPath: string,
    contents: string
): Promise<void> {
    const temporary = join(
        directory,
        `${file}.${String(process.pid)}.${randomUUID()}.tmp`
    )
    try {
        await writeFile(temporary, contents, 'utf8')
        await rename(temporary, targetPath)
    } catch (error) {
        await unlink(temporary).catch(() => undefined)
        throw error
    }
}

export async function writeDynamicIngressConfig(
    input: DynamicIngressWriteInput
): Promise<DynamicIngressWriteResult> {
    const { directory, file, contents } = input
    await mkdir(directory, { recursive: true })
    const lockPath = join(directory, LOCK_FILE)
    const handle = await acquireLock(lockPath)
    try {
        const targetPath = join(directory, file)
        const existing = await readIfPresent(targetPath)
        const next = Buffer.from(contents, 'utf8')
        if (existing !== null && existing.equals(next)) {
            return { file: targetPath, changed: false }
        }
        await replaceAtomically(directory, file, targetPath, contents)
        return { file: targetPath, changed: true }
    } finally {
        await handle.close().catch(() => undefined)
        await unlink(lockPath).catch(() => undefined)
    }
}
