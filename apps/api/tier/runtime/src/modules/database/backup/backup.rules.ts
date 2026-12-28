import {
    createCipheriv,
    createDecipheriv,
    createHash,
    hkdfSync,
    randomBytes,
} from 'node:crypto'

/**
 * Backup artifacts are encrypted CLIENT-SIDE with AES-256-GCM before they touch
 * the disk (FEAT-012). The key is derived from the node's backup purpose secret,
 * so a copied backup directory is useless without the node's secret.
 *
 * File format: `DBK1` | salt(16) | iv(12) | tag(16) | ciphertext.
 */
const MAGIC = Buffer.from('DBK1', 'ascii')
const SALT_LENGTH = 16
const IV_LENGTH = 12
const TAG_LENGTH = 16

export const BACKUP_ENCRYPTION = 'aes-256-gcm' as const

function deriveKey(secret: string, salt: Buffer): Buffer {
    if (secret.length < 16) {
        throw new Error(
            'The backup encryption secret is too short (minimum 16 characters)'
        )
    }
    return Buffer.from(
        hkdfSync('sha256', secret, salt, 'deployer/database-backup/v1', 32)
    )
}

export function sealBackup(plaintext: Buffer, secret: string): Buffer {
    const salt = randomBytes(SALT_LENGTH)
    const iv = randomBytes(IV_LENGTH)
    const cipher = createCipheriv('aes-256-gcm', deriveKey(secret, salt), iv)
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
    return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), ciphertext])
}

export function openBackup(sealed: Buffer, secret: string): Buffer {
    if (sealed.length < MAGIC.length + SALT_LENGTH + IV_LENGTH + TAG_LENGTH) {
        throw new Error('Backup artifact is truncated')
    }
    if (!sealed.subarray(0, MAGIC.length).equals(MAGIC)) {
        throw new Error('Backup artifact has an unknown format')
    }
    let offset = MAGIC.length
    const salt = sealed.subarray(offset, (offset += SALT_LENGTH))
    const iv = sealed.subarray(offset, (offset += IV_LENGTH))
    const tag = sealed.subarray(offset, (offset += TAG_LENGTH))
    const ciphertext = sealed.subarray(offset)

    const decipher = createDecipheriv(
        'aes-256-gcm',
        deriveKey(secret, salt),
        iv
    )
    decipher.setAuthTag(tag)
    // A wrong key or a corrupted artifact fails here, not silently: GCM authenticates.
    return Buffer.concat([decipher.update(ciphertext), decipher.final()])
}

/** Seal with the first available key; no key fails closed instead of writing plaintext. */
export function sealBackupWithKeys(
    plaintext: Buffer,
    keys: readonly string[]
): Buffer {
    const key = keys[0]
    if (key === undefined) {
        throw new Error('No backup encryption key is available')
    }
    return sealBackup(plaintext, key)
}

/** Open with the first key that authenticates; candidate order puts the current purpose key first. */
export function openBackupWithKeys(
    sealed: Buffer,
    keys: readonly string[]
): Buffer {
    let lastError: unknown = null
    for (const key of keys) {
        try {
            return openBackup(sealed, key)
        } catch (error) {
            lastError = error
        }
    }
    throw lastError instanceof Error
        ? lastError
        : new Error('No backup decryption key is available')
}

/**
 * SHA-256 of the SEALED artifact: what the execution row records and what a
 * restore re-checks before it writes anything. HEX, so it survives JSON.
 */
export function backupChecksum(sealed: Buffer): string {
    return createHash('sha256').update(sealed).digest('hex')
}

// ─── Cron ───────────────────────────────────────────────────────────────────

const FIELDS = ['minute', 'hour', 'dayOfMonth', 'month', 'dayOfWeek'] as const
const RANGES: Record<(typeof FIELDS)[number], [number, number]> = {
    minute: [0, 59],
    hour: [0, 23],
    dayOfMonth: [1, 31],
    month: [1, 12],
    dayOfWeek: [0, 6],
}

function parseCronField(
    field: string,
    name: (typeof FIELDS)[number]
): Set<number> {
    const [min, max] = RANGES[name]
    const values = new Set<number>()
    for (const part of field.split(',')) {
        const [rangePart, stepPart] = part.split('/')
        const step = stepPart === undefined ? 1 : Number(stepPart)
        if (!Number.isInteger(step) || step < 1) {
            throw new Error(`Invalid cron step in "${field}"`)
        }
        let start = min
        let end = max
        const range = rangePart ?? '*'
        if (range !== '*' && range !== '') {
            const [from, to] = range.split('-')
            start = Number(from)
            end = to === undefined ? start : Number(to)
            if (
                !Number.isInteger(start) ||
                !Number.isInteger(end) ||
                start < min ||
                end > max ||
                start > end
            ) {
                throw new Error(
                    `Invalid cron range "${range}" for ${name} (${String(min)}-${String(max)})`
                )
            }
        }
        for (let value = start; value <= end; value += step) values.add(value)
    }
    return values
}

/** Does `date` (UTC) match a 5-field cron expression? */
export function cronMatches(date: Date, expression: string): boolean {
    const parts = expression.trim().split(/\s+/)
    if (parts.length !== 5) {
        throw new Error(
            `A cron expression needs 5 fields, received ${String(parts.length)}`
        )
    }
    const empty = new Set<number>()
    const [
        minute = empty,
        hour = empty,
        dayOfMonth = empty,
        month = empty,
        dayOfWeek = empty,
    ] = parts.map((part, index) => {
        const name = FIELDS[index]
        if (name === undefined) {
            throw new Error(`Cron field index ${String(index)} is out of range`)
        }
        return parseCronField(part, name)
    })
    return (
        minute.has(date.getUTCMinutes()) &&
        hour.has(date.getUTCHours()) &&
        dayOfMonth.has(date.getUTCDate()) &&
        month.has(date.getUTCMonth() + 1) &&
        dayOfWeek.has(date.getUTCDay())
    )
}

/** The first minute strictly after `after` that matches, or null within a year. */
export function nextCronRun(after: Date, expression: string): Date | null {
    const probe = new Date(after.getTime())
    probe.setUTCSeconds(0, 0)
    probe.setUTCMinutes(probe.getUTCMinutes() + 1)
    for (let i = 0; i < 366 * 24 * 60; i++) {
        if (cronMatches(probe, expression)) return new Date(probe.getTime())
        probe.setUTCMinutes(probe.getUTCMinutes() + 1)
    }
    return null
}

// ─── Retention ──────────────────────────────────────────────────────────────

export type RetentionPolicy = {
    /** Keep at most N artifacts. 0 = unset. */
    readonly count: number
    /** Keep artifacts younger than D days. 0 = unset. */
    readonly days: number
    /** Keep the total under S bytes. 0 = unset. */
    readonly maxStorageBytes: number
}

export type RetentionCandidate = {
    readonly id: string
    readonly storageKey: string | null
    readonly startedAt: Date
    readonly sizeBytes: number
}

/**
 * Three dimensions, applied together: age, count and total size. Newest first,
 * so the artifacts that survive are always the most recent ones.
 */
export function planRetention(
    artifacts: readonly RetentionCandidate[],
    policy: RetentionPolicy,
    now: Date
): RetentionCandidate[] {
    const newestFirst = [...artifacts].sort(
        (a, b) => b.startedAt.getTime() - a.startedAt.getTime()
    )
    const doomed = new Set<string>()
    let kept = 0
    let bytes = 0

    for (const artifact of newestFirst) {
        const expiredByAge =
            policy.days > 0 &&
            now.getTime() - artifact.startedAt.getTime() >
                policy.days * 24 * 60 * 60 * 1000
        const expiredByCount = policy.count > 0 && kept >= policy.count
        const expiredBySize =
            policy.maxStorageBytes > 0 &&
            bytes + artifact.sizeBytes > policy.maxStorageBytes

        if (expiredByAge || expiredByCount || expiredBySize) {
            doomed.add(artifact.id)
            continue
        }
        kept += 1
        bytes += artifact.sizeBytes
    }

    return newestFirst.filter((artifact) => doomed.has(artifact.id))
}
