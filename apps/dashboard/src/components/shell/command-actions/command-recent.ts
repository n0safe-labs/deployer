import { readStorage, writeStorage } from '@/domains/preferences/storage'

import { COMMAND_ACTIONS, type CommandActionId } from './command-actions-model'

export const RECENT_COMMAND_STORAGE_KEY =
    'deployer.command-palette.recent-actions'
export const RECENT_COMMAND_LIMIT = 8

function isCommandActionId(value: string): value is CommandActionId {
    return Object.hasOwn(COMMAND_ACTIONS, value)
}

/** Keep only known action ids, drop duplicates, and bound the stored list. */
export function parseRecentCommands(raw: unknown): CommandActionId[] {
    if (!Array.isArray(raw)) return []
    const out: CommandActionId[] = []
    for (const value of raw) {
        if (typeof value !== 'string' || !isCommandActionId(value)) continue
        if (!out.includes(value)) out.push(value)
        if (out.length >= RECENT_COMMAND_LIMIT) break
    }
    return out
}

/** Newest first, one entry per action, bounded to `RECENT_COMMAND_LIMIT`. */
export function recordRecentCommand(
    current: readonly CommandActionId[],
    id: CommandActionId
): CommandActionId[] {
    return [id, ...current.filter((value) => value !== id)].slice(
        0,
        RECENT_COMMAND_LIMIT
    )
}

export function readRecentCommands(): CommandActionId[] {
    const raw = readStorage(RECENT_COMMAND_STORAGE_KEY)
    if (raw === null) return []
    try {
        return parseRecentCommands(JSON.parse(raw))
    } catch {
        return []
    }
}

export function writeRecentCommands(
    commands: readonly CommandActionId[]
): boolean {
    return writeStorage(
        RECENT_COMMAND_STORAGE_KEY,
        JSON.stringify(commands.slice(0, RECENT_COMMAND_LIMIT))
    )
}
