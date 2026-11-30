'use client'

import { useStore } from '@/mocks/store'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'
import { useFleetContainers } from '@/domains/fleet/hooks'

import {
    fsFor,
    fsStore,
    hostnameOf,
    killedStore,
    metricsFor,
    sessionFor,
    shellEnv,
    snapshotProcesses,
    terminalStore,
    updateFs,
    type ContainerSubject,
    type Signal,
    type TerminalSession,
} from './mock-data'
import { addDir, addFile, profileFor, removeTree, runCommand, type Fs } from './mock-fs'

/**
 * Hooks for the container detail page. The container itself comes from the real Fleet list; the
 * metrics, processes, files and shell are preview data (see `mock-data.ts`).
 */

// ─── The container (real) ───────────────────────────────────────────────────

/**
 * There is no single-container procedure yet, so the detail page reads the engine's list (the
 * 200 newest) and picks its container out of it. Same cache as the list page's own reads.
 */
export function useContainer(containerId: string) {
    const query = useFleetContainers({
        q: '',
        status: '',
        sort: 'name',
        direction: 'asc',
        limit: 200,
        offset: 0,
    })
    const container = query.data?.items.find((item) => item.id === containerId)
    return { query, container }
}

// ─── Metrics ────────────────────────────────────────────────────────────────

const tickOf = (ms: number) => Math.floor(Date.now() / ms)

export function useContainerMetrics(subject: ContainerSubject, enabled: boolean) {
    return useMockQuery(
        ['container', subject.id, 'metrics'],
        () => metricsFor(subject.id, tickOf(5_000)),
        { refetchInterval: 5_000, enabled }
    )
}

// ─── Processes ──────────────────────────────────────────────────────────────

export function useContainerProcesses(subject: ContainerSubject, enabled: boolean) {
    const killed = useStore(killedStore)[subject.id]
    return useMockQuery(
        ['container', subject.id, 'processes', String(killed?.length ?? 0)],
        () => snapshotProcesses(subject, tickOf(3_000), killedStore.get()[subject.id] ?? []),
        { refetchInterval: 3_000, enabled, latency: 120 }
    )
}

export function useSignalProcess(subject: ContainerSubject) {
    return useMockMutation<{ pid: number; signal: Signal }, { pid: number; signal: Signal }>({
        label: 'Send signal',
        success: (data) => `Sent SIG${data.signal} to process ${String(data.pid)}`,
        run: (input) => {
            if (input.pid === 1) {
                throw new Error(
                    'Process 1 ignores signals sent from inside the container. Stop or restart the container instead.'
                )
            }
            if (input.signal === 'KILL' || input.signal === 'TERM' || input.signal === 'INT') {
                killedStore.update((all) => ({
                    ...all,
                    [subject.id]: [...(all[subject.id] ?? []), input.pid],
                }))
            }
            return input
        },
        invalidate: [['container', subject.id, 'processes']],
    })
}

// ─── Files ──────────────────────────────────────────────────────────────────

export function useContainerFs(subject: ContainerSubject): Fs {
    return fsFor(useStore(fsStore), subject)
}

const TEXT_LIMIT = 200_000

async function readText(file: File): Promise<string | undefined> {
    if (file.size > TEXT_LIMIT) return undefined
    const looksText =
        file.type.startsWith('text/') ||
        /\.(txt|md|json|ya?ml|toml|env|conf|cfg|ini|log|js|mjs|ts|tsx|css|html|sh|sql|csv|xml)$/i.test(file.name)
    if (!looksText) return undefined
    try {
        return await file.text()
    } catch {
        return undefined
    }
}

export function useUploadFiles(subject: ContainerSubject) {
    return useMockMutation<{ dir: string; files: File[] }, number>({
        label: 'Upload files',
        success: (count) => (count === 1 ? 'File uploaded' : `${String(count)} files uploaded`),
        run: async ({ dir, files }) => {
            const entries = await Promise.all(
                files.map(async (file) => ({ name: file.name, size: file.size, content: await readText(file) }))
            )
            const now = new Date().toISOString()
            updateFs(subject, (fs) =>
                entries.reduce((next, entry) => addFile(next, dir, entry.name, entry.size, entry.content, now), fs)
            )
            return entries.length
        },
    })
}

export function useMakeFolder(subject: ContainerSubject) {
    return useMockMutation<{ dir: string; name: string }, string>({
        label: 'Create folder',
        success: 'Folder created',
        latency: 240,
        run: ({ dir, name }) => {
            updateFs(subject, (fs) => addDir(fs, dir, name, new Date().toISOString()))
            return name
        },
    })
}

export function useDeleteEntry(subject: ContainerSubject) {
    return useMockMutation<string, string>({
        label: 'Delete from container',
        success: 'Deleted from the container',
        latency: 240,
        run: (path) => {
            updateFs(subject, (fs) => removeTree(fs, path))
            return path
        },
    })
}

// ─── Terminal ───────────────────────────────────────────────────────────────

export function useTerminal(subject: ContainerSubject) {
    const session = sessionFor(useStore(terminalStore), subject)

    function write(change: (current: TerminalSession) => TerminalSession) {
        terminalStore.update((all) => ({ ...all, [subject.id]: change(sessionFor(all, subject)) }))
    }

    function run(line: string) {
        const fs = fsFor(fsStore.get(), subject)
        const killed = killedStore.get()[subject.id] ?? []
        const profile = profileFor(subject.image, subject.name)
        write((current) => {
            const result = runCommand(line, {
                fs,
                cwd: current.cwd,
                env: shellEnv(subject),
                processes: snapshotProcesses(subject, tickOf(3_000), killed),
                user: 'root',
                hostname: hostnameOf(subject),
                now: new Date(),
            })
            const input = { id: current.nextId, kind: 'input' as const, text: line, cwd: current.cwd }
            const lines = result.clear ? [] : [...current.lines, input]
            let nextId = current.nextId + 1
            if (!result.clear && result.output !== '') {
                lines.push({ id: nextId, kind: 'output', text: result.output })
                nextId += 1
            }
            const trimmed = line.trim()
            const history =
                trimmed === '' || current.history[current.history.length - 1] === trimmed
                    ? current.history
                    : [...current.history, trimmed].slice(-100)
            return { lines: lines.slice(-500), history, cwd: result.cwd || profile.appDir, nextId }
        })
    }

    function clear() {
        write((current) => ({ ...current, lines: [] }))
    }

    return { session, run, clear }
}
