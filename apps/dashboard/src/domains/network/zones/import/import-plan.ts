import type {
    NetworkDnsRecord,
    NetworkDnsRecordType,
} from '@deployer/bff-contracts'

import { sameContent } from '../../core/records'

import { MANAGED_REASON, type ParsedRow } from './import-parse'
import { normalizeHost } from '../models/zone-model'

/**
 * What importing parsed lines would do, given the records the zone holds now.
 *
 * Each line becomes one row with one result:
 *  - `create`    nothing in the zone answers this yet;
 *  - `skip`      the zone already has this exact record, or an earlier line of the file said it;
 *  - `conflict`  a record of the same type exists at this name with other content: the person
 *                chooses to keep it (default) or replace it;
 *  - `invalid`   the line cannot be used, with the reason (including a CNAME that would share a name);
 *  - `managed`   a type this platform only reads: listed and skipped.
 *
 * Nothing here talks to the provider; the apply step runs `importSteps` one request at a time.
 */

export type PlanAction = 'create' | 'skip' | 'conflict' | 'invalid' | 'managed'

export interface PlanRow {
    /** Stable per line: `line-12`. */
    key: string
    line: number
    action: PlanAction
    type: string
    name: string
    content: string
    ttl: number
    proxied: boolean | null
    /** Why a row is skipped or invalid, in a sentence. Empty for create. */
    reason: string
    /** For a conflict: the record that Replace would overwrite. */
    replaces: NetworkDnsRecord | undefined
    note: string | undefined
}

export type ConflictChoice = 'skip' | 'replace'

export interface ImportPlan {
    rows: PlanRow[]
    counts: Record<PlanAction, number>
}

export interface ImportStep {
    key: string
    line: number
    kind: 'create' | 'replace'
    /** `A www.example.com`, for lists and failures. */
    label: string
    /** The record a replace overwrites. */
    replaceId: string | undefined
    body: {
        type: NetworkDnsRecordType
        name: string
        content: string
        ttl: number
        proxied?: boolean
    }
}

interface Seen {
    type: string
    content: string
    line: number
}

function emptyCounts(): Record<PlanAction, number> {
    return { create: 0, skip: 0, conflict: 0, invalid: 0, managed: 0 }
}

export function planImport(
    parsed: readonly ParsedRow[],
    existing: readonly NetworkDnsRecord[]
): ImportPlan {
    const claimed = new Set<string>()
    const seen = new Map<string, Seen[]>()
    const rows: PlanRow[] = []
    const counts = emptyCounts()

    const push = (row: PlanRow) => {
        rows.push(row)
        counts[row.action] += 1
    }

    for (const row of parsed) {
        const key = `line-${String(row.line)}`
        if (row.status === 'managed') {
            push({
                key,
                line: row.line,
                action: 'managed',
                type: row.type,
                name: row.name,
                content: row.content,
                ttl: 1,
                proxied: null,
                reason: MANAGED_REASON,
                replaces: undefined,
                note: undefined,
            })
            continue
        }
        if (row.status === 'invalid') {
            push({
                key,
                line: row.line,
                action: 'invalid',
                type: '',
                name: '',
                content: row.raw,
                ttl: 1,
                proxied: null,
                reason: row.reason,
                replaces: undefined,
                note: undefined,
            })
            continue
        }

        const base = {
            key,
            line: row.line,
            type: row.type,
            name: row.name,
            content: row.content,
            ttl: row.ttl,
            proxied: row.proxied,
            note: row.note,
        }
        const name = normalizeHost(row.name)
        const inFile = seen.get(name) ?? []
        const here = existing.filter(
            (record) => normalizeHost(record.name) === name
        )
        const remember = () => {
            seen.set(name, [
                ...inFile,
                { type: row.type, content: row.content, line: row.line },
            ])
        }

        const repeat = inFile.find(
            (entry) =>
                entry.type === row.type &&
                sameContent(entry.content, row.content)
        )
        if (repeat !== undefined) {
            push({
                ...base,
                action: 'skip',
                reason: `Same record as line ${String(repeat.line)} of the file`,
                replaces: undefined,
            })
            continue
        }

        // A CNAME cannot share its name with any other record, in the file or in the zone.
        const otherInFile =
            row.type === 'CNAME'
                ? inFile.find(
                      (entry) =>
                          entry.type !== 'CNAME' ||
                          !sameContent(entry.content, row.content)
                  )
                : inFile.find((entry) => entry.type === 'CNAME')
        if (otherInFile !== undefined) {
            push({
                ...base,
                action: 'invalid',
                reason:
                    row.type === 'CNAME'
                        ? `A CNAME cannot share a name with the ${otherInFile.type} record on line ${String(otherInFile.line)}`
                        : `Line ${String(otherInFile.line)} makes this name a CNAME, which cannot share a name with a ${row.type} record`,
                replaces: undefined,
            })
            continue
        }
        const clash =
            row.type === 'CNAME'
                ? here.find((record) => record.type !== 'CNAME')
                : here.find((record) => record.type === 'CNAME')
        if (clash !== undefined) {
            push({
                ...base,
                action: 'invalid',
                reason:
                    row.type === 'CNAME'
                        ? `A ${clash.type} record already exists at this name, and a CNAME cannot share a name with it`
                        : `A CNAME already exists at this name, and a CNAME cannot share a name with a ${row.type} record`,
                replaces: undefined,
            })
            continue
        }

        const sameType = here.filter((record) => record.type === row.type)
        const exact = sameType.find((record) =>
            sameContent(record.content, row.content)
        )
        if (exact !== undefined) {
            remember()
            push({
                ...base,
                action: 'skip',
                reason: 'Already in the zone with the same value',
                replaces: undefined,
            })
            continue
        }

        const target = sameType.find(
            (record) => record.editable && !claimed.has(record.id)
        )
        remember()
        if (target !== undefined) {
            claimed.add(target.id)
            push({
                ...base,
                action: 'conflict',
                reason: `The zone has ${target.content} here`,
                replaces: target,
            })
            continue
        }
        push({
            ...base,
            action: 'create',
            reason: '',
            replaces: undefined,
            note:
                base.note ??
                (sameType.length > 0
                    ? 'The name then answers with both values'
                    : undefined),
        })
    }

    return { rows, counts }
}

/** What each row does after the person's choices; a conflict with no choice is kept. */
export function effectiveAction(
    row: PlanRow,
    choices: Readonly<Record<string, ConflictChoice | undefined>>
): 'create' | 'replace' | 'skip' | 'invalid' | 'managed' {
    if (row.action === 'conflict')
        return choices[row.key] === 'replace' ? 'replace' : 'skip'
    return row.action
}

/** The counts after the choices: how many are created, replaced and left alone. */
export function chosenCounts(
    plan: ImportPlan,
    choices: Readonly<Record<string, ConflictChoice | undefined>>
): {
    create: number
    replace: number
    skip: number
    invalid: number
    managed: number
} {
    const counts = { create: 0, replace: 0, skip: 0, invalid: 0, managed: 0 }
    for (const row of plan.rows) counts[effectiveAction(row, choices)] += 1
    return counts
}

/** The writes to make, in file order: creates, and replaces for the conflicts chosen as Replace. */
export function importSteps(
    plan: ImportPlan,
    choices: Readonly<Record<string, ConflictChoice | undefined>>
): ImportStep[] {
    const steps: ImportStep[] = []
    for (const row of plan.rows) {
        const action = effectiveAction(row, choices)
        if (action !== 'create' && action !== 'replace') continue
        const type = (['A', 'AAAA', 'CNAME', 'TXT'] as const).find(
            (entry) => entry === row.type
        )
        if (type === undefined) continue
        steps.push({
            key: row.key,
            line: row.line,
            kind: action,
            label: `${row.type} ${row.name}`,
            replaceId: action === 'replace' ? row.replaces?.id : undefined,
            body: {
                type,
                name: row.name,
                content: row.content,
                ttl: row.ttl,
                ...(type === 'TXT' ? {} : { proxied: row.proxied ?? false }),
            },
        })
    }
    return steps
}
