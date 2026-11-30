import { DNS_RECORD_TYPES, type DnsRecordType } from '../route.info'

/**
 * The record facts this workbench reads and the two plans it builds: which
 * writes an adoption needs, and what a bulk edit sends.
 *
 * Pure on purpose — the record editor, the bulk bar and the adoption panel all
 * ask the same questions, and `records.test.ts` pins the answers without a
 * browser. Nothing here talks to the provider: the API is the authority, these
 * functions only decide what to ask it (`wave-4/05` §2.3–2.4).
 */

/** The record fields every surface reads; a contract record is assignable. */
export interface ZoneRecordShape {
    id: string
    type: string
    name: string
    content: string
    ttl: number
    proxied?: boolean
}

/** Only the four types the writer can create or edit; MX/SRV/CAA are read-only here. */
export function isEditableType(type: string): type is DnsRecordType {
    return DNS_RECORD_TYPES.some((allowed) => allowed === type)
}

/** Trailing dots and case are DNS noise, not different answers. */
function normalize(value: string): string {
    return value.trim().toLowerCase().replace(/\.$/, '')
}

export function sameContent(left: string, right: string): boolean {
    return normalize(left) === normalize(right)
}

// ─── Record editor ───────────────────────────────────────────────────────

/**
 * The one content check per type. It catches the mistake before the provider
 * does (a paste with a scheme, an A record with three octets) and says what is
 * expected instead; the server still validates, this is not the boundary.
 */
export function contentError(
    type: DnsRecordType,
    value: string
): string | undefined {
    const trimmed = value.trim()
    if (trimmed === '') return 'A record needs a value.'
    if (type === 'TXT') return undefined
    if (/\s/.test(trimmed)) {
        return `A ${type} record takes one value, with no spaces.`
    }
    if (type === 'A') {
        const octets = trimmed.split('.')
        const valid =
            octets.length === 4 &&
            octets.every(
                (octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255
            )
        return valid
            ? undefined
            : 'An A record takes an IPv4 address, e.g. 203.0.113.10.'
    }
    if (type === 'AAAA') {
        const valid = trimmed.includes(':') && /^[0-9a-fA-F:.]+$/.test(trimmed)
        return valid
            ? undefined
            : 'An AAAA record takes an IPv6 address, e.g. 2001:db8::1.'
    }
    const valid =
        /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/i.test(
            trimmed
        ) && !trimmed.includes('..')
    return valid
        ? undefined
        : 'A CNAME points at a hostname only — no scheme, port or path.'
}

/**
 * The body of a `PATCH`. Type, name and content come from the stored record, so
 * an edit can never turn an existing row into a different one: the id stays and
 * only the changed field moves (`wave-3/16` §6 #5). `undefined` means the row's
 * type is read-only here and must not be written at all.
 */
export function patchBody(
    record: ZoneRecordShape,
    change: { ttl?: number; proxied?: boolean }
): {
    type: DnsRecordType
    name: string
    content: string
    ttl?: number
    proxied?: boolean
} | null {
    if (!isEditableType(record.type)) return null
    return {
        type: record.type,
        name: record.name,
        content: record.content,
        ttl: change.ttl ?? (record.ttl === 1 ? undefined : record.ttl),
        // A TXT record carries no proxy flag; sending one would write a second fact.
        proxied:
            record.type === 'TXT'
                ? undefined
                : (change.proxied ?? record.proxied),
    }
}

// ─── Adoption ────────────────────────────────────────────────────────────

/** The record set a lane planned: a name, one type, one value per answer. */
export interface PlannedLaneRecord {
    name: string
    type: DnsRecordType
    contents: readonly string[]
}

export type AdoptionStep =
    | {
          kind: 'create'
          name: string
          type: DnsRecordType
          content: string
      }
    | {
          kind: 'update'
          id: string
          name: string
          type: DnsRecordType
          content: string
          ttl: number
          proxied?: boolean
      }

export interface AdoptionPlan {
    /**
     * `create` — the name answers nothing yet; `match` — it already answers the
     * planned values; `conflict` — it answers something else, so the operator
     * chooses Keep (no write) or Replace (the steps below).
     */
    mode: 'create' | 'match' | 'conflict'
    steps: AdoptionStep[]
    /** Records at this name left exactly as they are — matched or another type. */
    kept: ZoneRecordShape[]
}

/**
 * What adopting a planned record would write, given what the zone answers now.
 *
 * Matching content is never rewritten (steady state costs no write). A planned
 * value with no answer reuses an existing record of the same type **in place** —
 * an update, not a delete-then-create — and only creates when the name has no
 * record of that type to carry it. Records of another type (MX, a certificate
 * TXT) are never touched: they are not this record's answers.
 */
export function planAdoption(
    planned: PlannedLaneRecord,
    existing: readonly ZoneRecordShape[]
): AdoptionPlan {
    const steps: AdoptionStep[] = []
    const claimed = new Set<string>()

    const pending: string[] = []
    for (const content of planned.contents) {
        const match = existing.find(
            (record) =>
                !claimed.has(record.id) &&
                record.type === planned.type &&
                sameContent(record.content, content)
        )
        if (match === undefined) {
            pending.push(content)
        } else {
            claimed.add(match.id)
        }
    }

    const reusable = existing.filter(
        (record) =>
            !claimed.has(record.id) &&
            record.type === planned.type &&
            isEditableType(record.type)
    )

    for (const content of pending) {
        const target = reusable.shift()
        if (target === undefined) {
            steps.push({
                kind: 'create',
                name: planned.name,
                type: planned.type,
                content,
            })
            continue
        }
        claimed.add(target.id)
        steps.push({
            kind: 'update',
            id: target.id,
            name: planned.name,
            type: planned.type,
            content,
            ttl: target.ttl,
            proxied: planned.type === 'TXT' ? undefined : target.proxied,
        })
    }

    const replaced = new Set(
        steps.flatMap((step) => (step.kind === 'update' ? [step.id] : []))
    )

    return {
        mode:
            existing.length === 0
                ? 'create'
                : steps.length === 0
                  ? 'match'
                  : 'conflict',
        steps,
        kept: existing.filter((record) => !replaced.has(record.id)),
    }
}

// ─── Bulk ────────────────────────────────────────────────────────────────

export interface BulkResult {
    id: string
    /** `A apps.example.com`, for the failure line. */
    label: string
    error: string | null
}

export function bulkSummary(results: readonly BulkResult[]): {
    ok: number
    failed: BulkResult[]
} {
    return {
        ok: results.filter((result) => result.error === null).length,
        failed: results.filter((result) => result.error !== null),
    }
}
