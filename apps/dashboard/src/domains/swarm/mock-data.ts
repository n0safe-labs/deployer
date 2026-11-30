import { createStore } from '@/mocks/store'
import { hash, int, pick, rng } from '@/mocks/random'

import { severityRank, type Severity } from './model'

/**
 * Sample data for the one screen in this domain whose backend is still unserved: the image scan.
 *
 * Everything derived from a name or id is stable, so an image looks the same on every visit.
 * Services, tasks, networks and events moved to `orpc.fleet.swarm*`; their builders were deleted
 * with the previews, not kept beside the real reads.
 */

const BOOT = Date.now()
const HOUR = 3_600_000

export interface Vulnerability {
    id: string
    cve: string
    severity: Severity
    packageName: string
    installed: string
    fixedIn: string | null
    title: string
}

export interface ImageLayer {
    index: number
    command: string
    sizeBytes: number
}

const PACKAGES = ['openssl', 'zlib', 'libcurl', 'busybox', 'glibc', 'musl', 'nghttp2', 'expat', 'sqlite-libs', 'libxml2', 'ncurses', 'tar', 'libgcrypt', 'krb5-libs']
const TITLES = [
    'Buffer over-read when parsing crafted input',
    'Denial of service through unbounded memory growth',
    'Improper certificate validation in a fallback path',
    'Out-of-bounds write in a decompression routine',
    'Path traversal while extracting an archive',
    'Use after free in a connection teardown',
]

export const scanStore = createStore<{ rev: number; scannedAt: Record<string, number> }>(() => ({
    rev: 0,
    scannedAt: {},
}))

export function scanFor(imageId: string): { vulnerabilities: Vulnerability[]; layers: ImageLayer[] } {
    const random = rng(`scan:${imageId}`)
    const total = int(random, 6, 22)
    const vulnerabilities: Vulnerability[] = []
    for (let index = 0; index < total; index += 1) {
        const roll = random()
        const severity: Severity = roll < 0.08 ? 'critical' : roll < 0.3 ? 'high' : roll < 0.7 ? 'medium' : 'low'
        const packageName = pick(random, PACKAGES)
        const major = int(random, 1, 3)
        const minor = int(random, 0, 24)
        const patch = int(random, 0, 9)
        const fixed = random() < 0.72
        const cve = `CVE-${String(int(random, 2022, 2026))}-${String(int(random, 1000, 49999)).padStart(5, '0')}`
        vulnerabilities.push({
            id: `${cve}:${packageName}`,
            cve,
            severity,
            packageName,
            installed: `${String(major)}.${String(minor)}.${String(patch)}`,
            fixedIn: fixed ? `${String(major)}.${String(minor)}.${String(patch + int(random, 1, 3))}` : null,
            title: pick(random, TITLES),
        })
    }
    const commands = [
        'ADD alpine-minirootfs.tar.gz /',
        'RUN apk add --no-cache ca-certificates tzdata',
        'WORKDIR /app',
        'COPY package.json bun.lock ./',
        'RUN bun install --frozen-lockfile --production',
        'COPY . .',
        'ENV NODE_ENV=production',
        'USER app',
        'EXPOSE 3000',
        'CMD ["bun", "run", "start"]',
    ]
    const layers = commands.map((command, index): ImageLayer => ({
        index,
        command,
        sizeBytes: command.startsWith('ADD')
            ? int(random, 3_000_000, 8_000_000)
            : /^(ENV|USER|EXPOSE|CMD|WORKDIR)/.test(command)
              ? 0
              : int(random, 200_000, 60_000_000),
    }))
    return {
        vulnerabilities: vulnerabilities.sort(
            (a, b) => severityRank(a.severity) - severityRank(b.severity) || a.cve.localeCompare(b.cve)
        ),
        layers,
    }
}

/** Anchor for "scanned 3 hours ago" until the user scans again. */
export function defaultScannedAt(imageId: string): number {
    return BOOT - (1 + (hash(imageId) % 36)) * HOUR
}
