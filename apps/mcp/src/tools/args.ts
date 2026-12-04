import { ToolInputError } from './types'

import type { ToolArguments } from './types'

export function optionalString(
    args: ToolArguments,
    key: string
): string | undefined {
    const value = args[key]
    return typeof value === 'string' ? value : undefined
}

export function optionalInteger(
    args: ToolArguments,
    key: string,
    fallback: number
): number {
    const value = args[key]
    return typeof value === 'number' && Number.isInteger(value)
        ? value
        : fallback
}

export function optionalBoolean(
    args: ToolArguments,
    key: string
): boolean | undefined {
    const value = args[key]
    return typeof value === 'boolean' ? value : undefined
}

export function requiredString(args: ToolArguments, key: string): string {
    const value = optionalString(args, key)
    if (value === undefined || value.length === 0) {
        throw new ToolInputError(`${key} is required.`)
    }
    return value
}

export function requiredInteger(args: ToolArguments, key: string): number {
    const value = args[key]
    if (typeof value !== 'number' || !Number.isInteger(value)) {
        throw new ToolInputError(`${key} is required and must be an integer.`)
    }
    return value
}

export function optionalId(
    args: ToolArguments,
    key: string
): string | undefined {
    const value = optionalString(args, key)
    return value === undefined || value.length === 0 ? undefined : value
}

export function pageArguments(
    args: ToolArguments,
    options: { readonly defaultLimit: number; readonly maxLimit: number }
): { readonly limit: number; readonly offset: number } {
    const limit = optionalInteger(args, 'limit', options.defaultLimit)
    const offset = optionalInteger(args, 'offset', 0)
    if (limit < 1 || limit > options.maxLimit) {
        throw new ToolInputError(
            `limit must be between 1 and ${String(options.maxLimit)}.`
        )
    }
    if (offset < 0) {
        throw new ToolInputError('offset must be zero or greater.')
    }
    return { limit, offset }
}

/** `DEPLOYER_PROJECT_ID` is the default for every project-scoped list read. */
export function resolvedProjectId(
    args: ToolArguments,
    fallback: string | undefined
): string | undefined {
    return optionalId(args, 'projectId') ?? fallback
}

export function encodeSegment(value: string): string {
    return encodeURIComponent(value)
}
