import { createStore } from '@/mocks/store'
import { between, hash, hexId, int, pick, rng, series, timeline } from '@/mocks/random'

import { profileFor, seedFs, type Fs, type ProcessRow } from './mock-fs'

/**
 * Sample data for the parts of a container the BFF does not expose yet: configuration, metrics,
 * processes, files and a shell. Everything is derived from the container id, so a container looks
 * the same on every visit, and the stores below keep what you change until the page is reloaded.
 */

export interface ContainerSubject {
    id: string
    name: string
    image: string | null
}

// ─── Configuration ──────────────────────────────────────────────────────────

export interface ContainerConfig {
    command: string
    restartPolicy: string
    networks: { name: string; ip: string }[]
    mounts: { source: string; target: string; mode: 'rw' | 'ro' }[]
    labels: Record<string, string>
}

export function configFor(subject: ContainerSubject): ContainerConfig {
    const random = rng(`config:${subject.id}`)
    const profile = profileFor(subject.image, subject.name)
    const stack = subject.name.split(/[-_.]/)[0] ?? subject.name
    return {
        command: profile.command,
        restartPolicy: pick(random, ['unless-stopped', 'always', 'on-failure:5']),
        networks: [
            { name: `${stack}_default`, ip: `172.18.0.${String(int(random, 2, 40))}` },
            { name: 'deployer_edge', ip: `10.20.0.${String(int(random, 2, 90))}` },
        ],
        mounts: [
            { source: `${stack}_data`, target: profile.appDir === '/app' ? '/app/data' : profile.appDir, mode: 'rw' },
            { source: '/etc/localtime', target: '/etc/localtime', mode: 'ro' },
        ],
        labels: {
            'com.docker.compose.project': stack,
            'com.docker.compose.service': subject.name,
            'org.opencontainers.image.source': `https://git.example.com/${stack}/${subject.name}`,
            'deployer.managed': 'true',
        },
    }
}

// ─── Metrics ────────────────────────────────────────────────────────────────

export const METRIC_POINTS = 60
const METRIC_STEP_MS = 60_000

export function metricsFor(id: string, tick: number) {
    const random = rng(`metrics:${id}`)
    const cpuBase = between(random, 6, 38)
    const memoryBase = between(random, 160, 780)
    const cpuAll = series(`cpu:${id}`, 600, { base: cpuBase, swing: cpuBase * 0.5, jitter: 4, min: 0.4, max: 100 })
    const memAll = series(`mem:${id}`, 600, { base: memoryBase, swing: memoryBase * 0.12, jitter: 6, min: 32, max: 2048 })
    const from = tick % (600 - METRIC_POINTS)
    return {
        cpu: cpuAll.slice(from, from + METRIC_POINTS),
        memory: memAll.slice(from, from + METRIC_POINTS),
        memoryLimit: 1024,
        times: timeline(METRIC_POINTS, METRIC_STEP_MS),
    }
}

// ─── Processes ──────────────────────────────────────────────────────────────

export const SIGNALS = ['TERM', 'KILL', 'HUP', 'INT'] as const
export type Signal = (typeof SIGNALS)[number]

/** Pids a user has signalled away, per container. */
export const killedStore = createStore<Record<string, number[]>>(() => ({}))

export function snapshotProcesses(subject: ContainerSubject, tick: number, killed: readonly number[]): ProcessRow[] {
    const profile = profileFor(subject.image, subject.name)
    const base = rng(`procs:${subject.id}`)
    const rows: ProcessRow[] = [
        { pid: 1, user: profile.user, cpu: 0, mem: 0, command: profile.command },
        ...profile.workers.map((command, index) => ({
            pid: 7 + index * int(base, 3, 17) + index,
            user: profile.user,
            cpu: 0,
            mem: 0,
            command,
        })),
        { pid: 301, user: 'root', cpu: 0, mem: 0, command: 'bash' },
        { pid: 342, user: 'root', cpu: 0, mem: 0, command: 'ps aux' },
    ]
    const unique = rows.filter((row, index) => rows.findIndex((other) => other.pid === row.pid) === index)
    return unique
        .filter((row) => !killed.includes(row.pid))
        .map((row) => {
            const jitter = rng(`tick:${subject.id}:${String(row.pid)}:${String(tick)}`)
            const weight = row.pid === 1 ? 14 : row.pid >= 300 ? 0.6 : 4
            return {
                ...row,
                cpu: Math.round(between(jitter, 0, weight) * 10) / 10,
                mem: Math.round((between(jitter, 0.4, weight / 3 + 0.8)) * 10) / 10,
            }
        })
}

// ─── Files ──────────────────────────────────────────────────────────────────

/** One filesystem per container id, seeded on first use. Cached so reads are referentially stable. */
export const fsStore = createStore<Record<string, Fs>>(() => ({}))
const seeds = new Map<string, Fs>()

export function fsFor(all: Record<string, Fs>, subject: ContainerSubject): Fs {
    const existing = all[subject.id]
    if (existing !== undefined) return existing
    let seeded = seeds.get(subject.id)
    if (seeded === undefined) {
        seeded = seedFs(subject.name, subject.image, Date.now())
        seeds.set(subject.id, seeded)
    }
    return seeded
}

export function updateFs(subject: ContainerSubject, change: (fs: Fs) => Fs): void {
    fsStore.update((all) => ({ ...all, [subject.id]: change(fsFor(all, subject)) }))
}

// ─── Terminal ───────────────────────────────────────────────────────────────

export interface TerminalLine {
    id: number
    kind: 'input' | 'output'
    text: string
    /** The directory the prompt showed (inputs only). */
    cwd?: string
}

export interface TerminalSession {
    lines: TerminalLine[]
    history: string[]
    cwd: string
    nextId: number
}

export const terminalStore = createStore<Record<string, TerminalSession>>(() => ({}))

export function initialSession(subject: ContainerSubject): TerminalSession {
    const profile = profileFor(subject.image, subject.name)
    return {
        lines: [
            {
                id: 0,
                kind: 'output',
                text: `Connected to ${subject.name} (${hexId(subject.id, 12)}). Type help to list the commands.`,
            },
        ],
        history: [],
        cwd: profile.appDir,
        nextId: 1,
    }
}

const sessions = new Map<string, TerminalSession>()
export function sessionFor(all: Record<string, TerminalSession>, subject: ContainerSubject): TerminalSession {
    const existing = all[subject.id]
    if (existing !== undefined) return existing
    let seeded = sessions.get(subject.id)
    if (seeded === undefined) {
        seeded = initialSession(subject)
        sessions.set(subject.id, seeded)
    }
    return seeded
}

export function shellEnv(subject: ContainerSubject): Record<string, string> {
    const profile = profileFor(subject.image, subject.name)
    return {
        PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        HOSTNAME: hexId(subject.id, 12),
        HOME: '/root',
        TERM: 'xterm',
        ...profile.env,
    }
}

export function hostnameOf(subject: ContainerSubject): string {
    return hexId(subject.id, 12)
}

export function seedOf(text: string): number {
    return hash(text)
}
