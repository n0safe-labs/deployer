import type {
    NetworkDnsRecord,
    NetworkDnsRecordCheck,
    NetworkDnsRecordType,
    NetworkDnsZone,
    NetworkLaneRecord,
} from '@deployer/bff-contracts'

import { GroupsPath } from '@/routes'

import { groupById, pathOfGroup } from '../../../tree/core/path'
import { hasValue } from '../../../tree/settings-previews/settings'
import { sameContent, ttlLabel } from '../../core/records'

import type { TreeState } from '../../../tree/core/types'

/**
 * What the zone screens ask of a zone and its records, answered once and without a browser:
 * which groups use a zone, how a zone status reads, how a typed name becomes a full name, what a
 * record would do, and whether the name already answers something.
 *
 * The provider stays the authority; these functions only decide what to show and what to ask.
 */

/** A route segment as the id it stands for. A segment that is not valid percent-encoding is kept as it is. */
export function decodeSegment(segment: string): string {
    try {
        return decodeURIComponent(segment)
    } catch {
        return segment
    }
}

// ─── Hosts ────────────────────────────────────────────────────────────────

/** Case and one trailing dot are DNS noise, not a different name. */
export function normalizeHost(value: string): string {
    return value.trim().toLowerCase().replace(/\.$/, '')
}

/** Is `host` the zone itself or a name below it. `notexample.com` is not inside `example.com`. */
export function isWithinZone(host: string, zoneName: string): boolean {
    const name = normalizeHost(host)
    const zone = normalizeHost(zoneName)
    return zone !== '' && (name === zone || name.endsWith(`.${zone}`))
}

/**
 * A name typed in the record form, made a full name. `shop` in `example.com` is
 * `shop.example.com`, `@` is the zone itself, and a name already ending in the zone is kept.
 * Empty stays empty.
 */
export function toFqdn(input: string, zoneName: string): string {
    const zone = normalizeHost(zoneName)
    const value = normalizeHost(input)
    if (value === '') return ''
    if (value === '@') return zone
    if (value === zone || value.endsWith(`.${zone}`)) return value
    return `${value}.${zone}`
}

const LABEL = /^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$/

/** Why a typed record name cannot be used in this zone, or undefined when it can. */
export function recordNameError(
    input: string,
    zoneName: string
): string | undefined {
    const value = normalizeHost(input)
    if (value === '') {
        return 'Enter the name, such as shop, or @ for the zone itself'
    }
    if (/\s/.test(value)) return 'A name has no spaces'
    const full = toFqdn(input, zoneName)
    if (full.length > 253) return 'A name is at most 253 characters'
    const labels = full.split('.')
    for (let index = 0; index < labels.length; index += 1) {
        const label = labels[index] ?? ''
        if (label === '') return 'A name cannot have an empty part between dots'
        if (index === 0 && label === '*') continue
        if (!LABEL.test(label)) {
            return `“${label}” is not a valid part of a name. Use letters, numbers and dashes, up to 63 characters`
        }
    }
    return undefined
}

// ─── Zones ────────────────────────────────────────────────────────────────

export type ZoneTone = 'live' | 'idle' | 'fault'

export interface ZoneStatusModel {
    tone: ZoneTone
    /** The provider's word, capitalised. An unknown status is shown as reported. */
    word: string
    /** One plain sentence about what the status means, for the statuses that need it. */
    hint: string | undefined
}

function capitalise(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * A zone status in words. Only the statuses providers document get a tone; anything else is shown
 * as reported with a neutral mark, never given a meaning it may not have.
 */
export function zoneStatus(status: string): ZoneStatusModel {
    const word = status.trim().toLowerCase()
    switch (word) {
        case '':
            return { tone: 'idle', word: 'Not reported', hint: undefined }
        case 'active':
            return { tone: 'live', word: 'Active', hint: undefined }
        case 'pending':
        case 'initializing':
            return {
                tone: 'idle',
                word: capitalise(word),
                hint: 'The provider has not yet seen the domain’s name servers change to the ones listed here.',
            }
        case 'moved':
            return {
                tone: 'fault',
                word: 'Moved',
                hint: 'The domain no longer points at the name servers listed here.',
            }
        case 'deactivated':
        case 'deleted':
            return {
                tone: 'fault',
                word: capitalise(word),
                hint: 'The provider no longer serves this zone.',
            }
        default:
            return { tone: 'idle', word: status.trim(), hint: undefined }
    }
}

export type ZoneSort = { id: string; direction: 'asc' | 'desc' } | null

/** Zones whose name, status or name servers contain the text. Empty text keeps them all. */
export function filterZones(
    zones: readonly NetworkDnsZone[],
    query: string
): NetworkDnsZone[] {
    const text = query.trim().toLowerCase()
    if (text === '') return [...zones]
    return zones.filter(
        (zone) =>
            zone.name.toLowerCase().includes(text) ||
            zone.status.toLowerCase().includes(text) ||
            zone.nameServers.some((server) =>
                server.toLowerCase().includes(text)
            )
    )
}

/** By name unless a column is chosen; a status sort falls back to the name. */
export function sortZones(
    zones: readonly NetworkDnsZone[],
    sort: ZoneSort
): NetworkDnsZone[] {
    const byName = (a: NetworkDnsZone, b: NetworkDnsZone): number =>
        a.name.localeCompare(b.name)
    const list = [...zones]
    if (sort === null) return list.sort(byName)
    const sign = sort.direction === 'asc' ? 1 : -1
    if (sort.id === 'status') {
        return list.sort(
            (a, b) => sign * a.status.localeCompare(b.status) || byName(a, b)
        )
    }
    return list.sort((a, b) => sign * byName(a, b))
}

/** The address of a group's domain settings. */
export function groupDomainsHref(path: string): string {
    return GroupsPath(
        { path: path.split('/').filter((part) => part !== '') },
        { tab: 'settings', section: 'domains' }
    )
}

export interface ZoneUse {
    groupId: string
    groupName: string
    /** The group's path, `northwind/storefront`. */
    path: string
    /** The domain the group set, normalised. */
    domain: string
    href: string
}

/**
 * The groups whose `domains.domain` is this zone or a name below it, by path. A setting that only
 * narrows (no value) names no domain and is skipped. A group counts once.
 */
export function groupsUsingZone(state: TreeState, zoneName: string): ZoneUse[] {
    const uses: ZoneUse[] = []
    const seen = new Set<string>()
    for (const entry of state.settings) {
        if (entry.key !== 'domains.domain' || !hasValue(entry)) continue
        if (typeof entry.value !== 'string') continue
        if (!isWithinZone(entry.value, zoneName)) continue
        const group = groupById(state, entry.nodeId)
        if (group === undefined || seen.has(group.id)) continue
        const path = pathOfGroup(state, group.id)
        if (path === '') continue
        seen.add(group.id)
        uses.push({
            groupId: group.id,
            groupName: group.name,
            path,
            domain: normalizeHost(entry.value),
            href: groupDomainsHref(path),
        })
    }
    return uses.sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * How a zone relates to the platform's public domain: `exact` the zone is that domain, `contains`
 * the domain is a name inside the zone, null when unrelated or when no public domain is set.
 */
export function platformDomainRole(
    zoneName: string,
    publicDomain: string | null
): 'exact' | 'contains' | null {
    if (publicDomain === null || normalizeHost(publicDomain) === '') return null
    if (normalizeHost(publicDomain) === normalizeHost(zoneName)) return 'exact'
    return isWithinZone(publicDomain, zoneName) ? 'contains' : null
}

// ─── Records ──────────────────────────────────────────────────────────────

export const RECORD_TYPE_FILTERS = ['any', 'A', 'AAAA', 'CNAME', 'TXT'] as const

/** Only the address and alias types can be proxied; a TXT record has no proxy flag. */
export function supportsProxy(type: NetworkDnsRecordType): boolean {
    return type !== 'TXT'
}

/** Records whose name or content contains the text. Empty text keeps them all. */
export function filterRecords(
    records: readonly NetworkDnsRecord[],
    query: string
): NetworkDnsRecord[] {
    const text = query.trim().toLowerCase()
    if (text === '') return [...records]
    return records.filter(
        (record) =>
            record.name.toLowerCase().includes(text) ||
            record.content.toLowerCase().includes(text)
    )
}

/** The types in these records that cannot be edited here, each once, in order. */
export function readOnlyTypes(records: readonly NetworkDnsRecord[]): string[] {
    return [
        ...new Set(
            records
                .filter((record) => !record.editable)
                .map((record) => record.type)
        ),
    ].sort()
}

/** Which platform lane's record this is, when the lane's planned name, type and value match it. */
export function laneUsing(
    record: Pick<NetworkDnsRecord, 'name' | 'type' | 'content'>,
    laneRecords: readonly NetworkLaneRecord[]
): NetworkLaneRecord['lane'] | null {
    const name = normalizeHost(record.name)
    const hit = laneRecords.find(
        (lane) =>
            normalizeHost(lane.name) === name &&
            lane.type === record.type &&
            lane.contents.some((content) =>
                sameContent(content, record.content)
            )
    )
    return hit === undefined ? null : hit.lane
}

// ─── TTL ──────────────────────────────────────────────────────────────────

/** Automatic (1) and the lifetimes worth choosing, from one minute to one day. */
export const TTL_SECONDS: readonly number[] = [
    1, 60, 120, 300, 600, 900, 1800, 3600, 7200, 18000, 43200, 86400,
]

/** The TTL choices, plus the record's own lifetime when it is not one of them, in order. */
export function ttlChoices(
    current?: number
): { value: string; label: string }[] {
    const all =
        current === undefined || TTL_SECONDS.includes(current)
            ? [...TTL_SECONDS]
            : [...TTL_SECONDS, current].sort((a, b) => a - b)
    return all.map((seconds) => ({
        value: String(seconds),
        label: ttlLabel(seconds),
    }))
}

// ─── What a record does ───────────────────────────────────────────────────

export interface RecordPreviewInput {
    mode: 'create' | 'edit'
    type: NetworkDnsRecordType
    /** The full name the record will have. */
    fqdn: string
    content: string
    proxied: boolean
    ttl: number
    /** The account's kind in words, `Cloudflare`. */
    providerLabel: string
}

/** One sentence about the consequence of saving, built from what is typed. */
export function recordPreview(input: RecordPreviewInput): string {
    const verb = input.mode === 'create' ? 'Creates' : 'Changes'
    const content = input.content.trim()
    if (input.type === 'TXT') {
        const shown = content.length > 60 ? `${content.slice(0, 60)}…` : content
        return `${verb} a text record at ${input.fqdn}: “${shown}”`
    }
    const head = `${verb} ${input.fqdn} → ${content}`
    if (input.proxied) return `${head}, proxied through ${input.providerLabel}`
    return input.ttl === 1
        ? `${head}, answered directly`
        : `${head}, answered directly and cached for ${ttlLabel(input.ttl)}`
}

export interface ConflictNote {
    /**
     * `clear` nothing there · `duplicate` the same record exists · `conflict` the write would clash
     * or double the answer · `other` records of another type stay · `unknown` the check did not run.
     */
    kind: 'clear' | 'duplicate' | 'conflict' | 'other' | 'unknown'
    text: string
}

function typesOf(records: readonly NetworkDnsRecord[]): string {
    return [...new Set(records.map((record) => record.type))].join(', ')
}

/**
 * What the zone answers at a name now, read against the record about to be written. Records of
 * another type never conflict, except a CNAME, which cannot share its name with anything.
 */
export function conflictNote(
    check: Pick<
        NetworkDnsRecordCheck,
        'exists' | 'records' | 'notChecked' | 'detail'
    >,
    input: { type: NetworkDnsRecordType; content: string; ignoreId?: string }
): ConflictNote {
    if (check.notChecked.length > 0 || check.exists === null) {
        return {
            kind: 'unknown',
            text: `Could not check what this name answers now${check.detail === null ? '' : `: ${check.detail}`}. You can still add the record.`,
        }
    }
    const here = check.records.filter((record) => record.id !== input.ignoreId)
    if (here.length === 0) {
        return { kind: 'clear', text: 'Nothing answers at this name yet.' }
    }
    const sameType = here.filter((record) => record.type === input.type)
    if (sameType.some((record) => sameContent(record.content, input.content))) {
        return {
            kind: 'duplicate',
            text: `This exact ${input.type} record already exists at this name.`,
        }
    }
    if (input.type === 'CNAME') {
        return {
            kind: 'conflict',
            text: `Records already exist at this name (${typesOf(here)}). A CNAME cannot share a name with another record.`,
        }
    }
    if (sameType.length > 0) {
        return {
            kind: 'conflict',
            text: `A ${input.type} record already exists at this name with different content: ${sameType.map((record) => record.content).join(', ')}. Adding another makes the name answer with both.`,
        }
    }
    if (here.some((record) => record.type === 'CNAME')) {
        return {
            kind: 'conflict',
            text: `A CNAME already exists at this name, and a CNAME cannot share a name with a ${input.type} record.`,
        }
    }
    return {
        kind: 'other',
        text: `This name already has other records (${typesOf(here)}). They stay as they are.`,
    }
}

// ─── Deleting several ─────────────────────────────────────────────────────

/** From this many records on, deleting asks for the count to be typed. */
export const TYPED_CONFIRM_FROM = 5

/** The phrase to type before a bulk delete, or undefined for a small one. */
export function bulkConfirmPhrase(count: number): string | undefined {
    return count >= TYPED_CONFIRM_FROM
        ? `delete ${String(count)} records`
        : undefined
}
