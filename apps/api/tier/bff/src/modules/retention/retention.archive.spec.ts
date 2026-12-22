import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    createRuntimeLogArchivePort,
    RUNTIME_LOG_ARCHIVE_DIR_ENV,
    RUNTIME_LOG_ARCHIVE_MAX_BATCH_LINES,
    type RuntimeLogArchiveRecord,
} from './retention.archive'
import {
    RUNTIME_LOG_ARCHIVE_DEPENDENCY,
    RUNTIME_LOG_ARCHIVE_MANUAL_PATH,
} from './retention.rules'

const directories: string[] = []

function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-log-archive-'))
    directories.push(dir)
    return dir
}

afterEach(() => {
    for (const dir of directories.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const RECORD: RuntimeLogArchiveRecord = {
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: 'org-a',
    projectId: null,
    serviceId: null,
    occurredAt: '2026-12-16T00:00:00.000Z',
    fingerprint: 'fp-1',
    containerId: 'container-1',
    containerName: 'api',
    stream: 'stdout',
    level: 'info',
    message: 'hello',
    source: 'container',
}

describe('runtime-log archive live adapter', () => {
    it('reports unconfigured honestly and refuses append without deleting', async () => {
        const port = createRuntimeLogArchivePort({ env: {} })
        const status = await Effect.runPromise(port.status())
        expect(status).toMatchObject({
            available: false,
            dependency: RUNTIME_LOG_ARCHIVE_DEPENDENCY,
            manualPath: RUNTIME_LOG_ARCHIVE_MANUAL_PATH,
        })
        const failed = await Effect.runPromiseExit(port.append([RECORD]))
        expect(failed._tag).toBe('Failure')
        const error = await Effect.runPromise(
            port.append([RECORD]).pipe(
                Effect.flip,
                Effect.map((failure) => failure.reason)
            )
        )
        expect(error).toContain(RUNTIME_LOG_ARCHIVE_DIR_ENV)
    })

    it('appends JSONL lines to the configured directory and reports available', async () => {
        const dir = join(tempDir(), 'archive')
        const port = createRuntimeLogArchivePort({
            env: { [RUNTIME_LOG_ARCHIVE_DIR_ENV]: dir },
        })
        const status = await Effect.runPromise(port.status())
        expect(status.available).toBe(true)
        const result = await Effect.runPromise(
            port.append([
                RECORD,
                { ...RECORD, id: '22222222-2222-4222-8222-222222222222' },
            ])
        )
        expect(result).toEqual({ appended: 2 })
        const file = join(dir, 'runtime-logs-org-a.jsonl')
        const lines = readFileSync(file, 'utf8').trim().split('\n')
        expect(lines).toHaveLength(2)
        expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
            id: RECORD.id,
            message: 'hello',
            organizationId: 'org-a',
        })
        expect(JSON.parse(lines[1] ?? '{}')).toMatchObject({
            id: '22222222-2222-4222-8222-222222222222',
        })
    })

    it('fails append when the configured path cannot be written', async () => {
        const filePath = join(tempDir(), 'not-a-directory')
        writeFileSync(filePath, 'file')
        const port = createRuntimeLogArchivePort({
            env: { [RUNTIME_LOG_ARCHIVE_DIR_ENV]: filePath },
        })
        const status = await Effect.runPromise(port.status())
        expect(status.available).toBe(false)
        const reason = await Effect.runPromise(
            port.append([RECORD]).pipe(
                Effect.flip,
                Effect.map((failure) => {
                    expect(failure.code).toBe('write_failed')
                    return failure.reason
                })
            )
        )
        expect(reason.length).toBeGreaterThan(0)
    })

    it('refuses a batch over the bounded line maximum', async () => {
        const dir = tempDir()
        const port = createRuntimeLogArchivePort({
            env: { [RUNTIME_LOG_ARCHIVE_DIR_ENV]: dir },
        })
        const records = Array.from(
            { length: RUNTIME_LOG_ARCHIVE_MAX_BATCH_LINES + 1 },
            (_, index) => ({
                ...RECORD,
                id: `${String(index).padStart(8, '0')}-1111-4111-8111-111111111111`,
            })
        )
        const failure = await Effect.runPromise(
            port.append(records).pipe(Effect.flip)
        )
        expect(failure.reason).toContain('bounded maximum')
    })
})
