/**
 * Group release settings: approvals, the number of approvers, and freeze windows.
 *
 * Pure functions only. `group_settings` stores JSON, and the freeze windows are a JSON STRING
 * behind a text control, so the write path needs a parser that refuses a malformed list before
 * it is inherited by every service below the group. Runtime parses the same value again when it
 * decides whether a release is blocked or queued.
 */

export const RELEASE_APPROVALS_KEY = 'releases.approvals'
export const RELEASE_APPROVERS_KEY = 'releases.approvers'
export const RELEASE_FREEZE_WINDOWS_KEY = 'releases.freezeWindows'

/** A release cannot need more approvers than a small team, and the number control mirrors this. */
export const MAX_RELEASE_APPROVERS = 10

/** Enough recurring windows for a year of holidays; more is a sign the setting is being misused. */
export const MAX_FREEZE_WINDOWS = 20

export type FreezeWindowSetting = {
    id: string
    name: string
    /** Weekdays, 0 (Sunday) to 6 (Saturday). Empty means every day. */
    days: number[]
    /** `HH:MM`, 24-hour. */
    from: string
    /** `HH:MM`, 24-hour. `from` later than `to` crosses midnight; runtime decides what that means. */
    to: string
    timezone: string
    action: 'block' | 'queue'
    enabled: boolean
}

export type ParsedFreezeWindows = {
    windows: FreezeWindowSetting[]
    problems: string[]
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/
const TIME_MESSAGE = 'is not a time from 00:00 to 23:59'

type RawWindow = Record<string, unknown>

type WindowEntry = {
    readonly fallbackId: string
    readonly raw: unknown
    readonly position: number
}

function asRecord(value: unknown): RawWindow | null {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }
    return value as RawWindow
}

function isKnownTimeZone(timezone: string): boolean {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: timezone })
        return true
    } catch {
        return false
    }
}

function timeProblem(field: 'from' | 'to', value: unknown): string | null {
    if (typeof value !== 'string') {
        return `${field} must be a time from 00:00 to 23:59`
    }
    return TIME_PATTERN.test(value) ? null : `"${value}" ${TIME_MESSAGE}`
}

function normalizedTime(value: string): string {
    return value.slice(0, 5)
}

function windowLabel(position: number): string {
    return `freeze window ${String(position)}`
}

function parseWindow(
    entry: WindowEntry,
    problems: string[]
): FreezeWindowSetting | null {
    const label = windowLabel(entry.position)
    let raw = entry.raw

    if (typeof raw === 'string') {
        try {
            raw = JSON.parse(raw) as unknown
        } catch {
            problems.push(`${label} is not valid JSON.`)
            return null
        }
    }

    const window = asRecord(raw)
    if (window === null) {
        problems.push(`${label} must be a window object.`)
        return null
    }

    const entryProblems: string[] = []

    const rawName = window['name']
    const name = typeof rawName === 'string' ? rawName.trim() : ''
    if (name === '') entryProblems.push(`${label} needs a name.`)

    const days: number[] = []
    const rawDays = window['days']
    if (rawDays !== undefined) {
        if (!Array.isArray(rawDays)) {
            entryProblems.push(
                `${label}: days must be whole numbers from 0 (Sunday) to 6 (Saturday).`
            )
        } else {
            for (const day of rawDays) {
                if (
                    typeof day !== 'number' ||
                    !Number.isInteger(day) ||
                    day < 0 ||
                    day > 6
                ) {
                    entryProblems.push(
                        `${label}: ${String(day)} is not a day from 0 (Sunday) to 6 (Saturday).`
                    )
                    continue
                }
                if (days.includes(day)) {
                    entryProblems.push(
                        `${label}: day ${String(day)} is listed twice.`
                    )
                    continue
                }
                days.push(day)
            }
        }
    }

    const rawFrom = window['from']
    const fromProblem = timeProblem('from', rawFrom)
    if (fromProblem !== null) entryProblems.push(`${label}: ${fromProblem}`)

    const rawTo = window['to']
    const toProblem = timeProblem('to', rawTo)
    if (toProblem !== null) entryProblems.push(`${label}: ${toProblem}`)

    let timezone = ''
    const rawTimezone = window['timezone']
    if (typeof rawTimezone !== 'string' || rawTimezone.trim() === '') {
        entryProblems.push(`${label}: timezone is required.`)
    } else if (!isKnownTimeZone(rawTimezone)) {
        entryProblems.push(
            `${label}: "${rawTimezone}" is not a time zone this server knows.`
        )
    } else {
        timezone = rawTimezone
    }

    let action: FreezeWindowSetting['action'] = 'block'
    const rawAction = window['action']
    if (rawAction === 'block' || rawAction === 'queue') {
        action = rawAction
    } else {
        entryProblems.push(`${label}: action must be "block" or "queue".`)
    }

    let enabled = true
    const rawEnabled = window['enabled']
    if (rawEnabled !== undefined) {
        if (typeof rawEnabled !== 'boolean') {
            entryProblems.push(`${label}: enabled must be true or false.`)
        } else {
            enabled = rawEnabled
        }
    }

    const explicitId = window['id']
    const id =
        typeof explicitId === 'string' && explicitId.trim() !== ''
            ? explicitId.trim()
            : entry.fallbackId

    if (entryProblems.length > 0) {
        problems.push(...entryProblems)
        return null
    }

    return {
        id,
        name,
        days,
        from: typeof rawFrom === 'string' ? normalizedTime(rawFrom) : '',
        to: typeof rawTo === 'string' ? normalizedTime(rawTo) : '',
        timezone,
        action,
        enabled,
    }
}

function parseWindowEntries(
    entries: readonly WindowEntry[]
): ParsedFreezeWindows {
    const problems: string[] = []
    const windows: FreezeWindowSetting[] = []
    const ids = new Set<string>()

    if (entries.length > MAX_FREEZE_WINDOWS) {
        problems.push(
            `freeze windows holds ${String(entries.length)} windows; at most ${String(MAX_FREEZE_WINDOWS)} may be set.`
        )
    }

    for (const entry of entries.slice(0, MAX_FREEZE_WINDOWS)) {
        const window = parseWindow(entry, problems)
        if (window === null) continue
        if (ids.has(window.id)) {
            problems.push(
                `${windowLabel(entry.position)}: the id "${window.id}" is used by more than one window.`
            )
            continue
        }
        ids.add(window.id)
        windows.push(window)
    }

    return { windows, problems }
}

/**
 * Reads a stored freeze-window value: JSON text, an array of windows, or a record of
 * id -> window (object or JSON text). Returns every problem written for a person.
 */
export function parseFreezeWindowsSetting(value: unknown): ParsedFreezeWindows {
    let setting = value
    if (typeof setting === 'string') {
        try {
            setting = JSON.parse(setting) as unknown
        } catch {
            return {
                windows: [],
                problems: ['freeze windows is not valid JSON.'],
            }
        }
    }

    if (Array.isArray(setting)) {
        return parseWindowEntries(
            setting.map((raw, index) => ({
                fallbackId: `window-${String(index + 1)}`,
                raw,
                position: index + 1,
            }))
        )
    }

    const record = asRecord(setting)
    if (record !== null) {
        return parseWindowEntries(
            Object.entries(record).map(([key, raw], index) => ({
                fallbackId:
                    key.trim() === '' ? `window-${String(index + 1)}` : key,
                raw,
                position: index + 1,
            }))
        )
    }

    return {
        windows: [],
        problems: [
            'freeze windows must be a list of windows, an object keyed by window id, or JSON text.',
        ],
    }
}

/** The canonical stored form: the list, with only the stored fields, in a fixed key order. */
export function freezeWindowsSettingValue(
    windows: readonly FreezeWindowSetting[]
): string {
    return JSON.stringify(
        windows.map((window) => ({
            id: window.id,
            name: window.name,
            days: [...window.days],
            from: window.from,
            to: window.to,
            timezone: window.timezone,
            action: window.action,
            enabled: window.enabled,
        }))
    )
}

/** Defence in depth for the number control: an integer 1..10, or a numeric string for it. */
export function approversSettingProblem(value: unknown): string | null {
    const message = `Approvers required must be a whole number from 1 to ${String(MAX_RELEASE_APPROVERS)}.`
    if (typeof value === 'number') {
        return Number.isInteger(value) &&
            value >= 1 &&
            value <= MAX_RELEASE_APPROVERS
            ? null
            : message
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value)
        return Number.isInteger(parsed) &&
            parsed >= 1 &&
            parsed <= MAX_RELEASE_APPROVERS
            ? null
            : message
    }
    return message
}

/** `releases.approvals` stays a boolean toggle for every dashboard consumer. */
export function approvalsSettingProblem(value: unknown): string | null {
    return typeof value === 'boolean'
        ? null
        : 'Releases need approval must be true or false.'
}

export type ReleaseSettingsPatchInput = {
    readonly approvals?: boolean
    readonly approvers?: number
    readonly windows?: readonly FreezeWindowSetting[]
}

/** The group-settings patch for the three release keys; an omitted field is not written. */
export function releaseSettingsPatch(
    input: ReleaseSettingsPatchInput
): Record<string, unknown> {
    const patch: Record<string, unknown> = {}
    if (input.approvals !== undefined) {
        patch[RELEASE_APPROVALS_KEY] = input.approvals
    }
    if (input.approvers !== undefined) {
        patch[RELEASE_APPROVERS_KEY] = input.approvers
    }
    if (input.windows !== undefined) {
        patch[RELEASE_FREEZE_WINDOWS_KEY] = freezeWindowsSettingValue(
            input.windows
        )
    }
    return patch
}
