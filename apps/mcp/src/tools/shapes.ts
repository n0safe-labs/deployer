import { BffError } from '../lib/errors'

export function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

export function requireRecord(
    value: unknown,
    what: string
): Record<string, unknown> {
    const record = asRecord(value)
    if (record === null) {
        throw new BffError(
            'invalid-response',
            `The Deployer API's ${what} response was not an object.`
        )
    }
    return record
}

export function requireArray(value: unknown, what: string): readonly unknown[] {
    if (!Array.isArray(value)) {
        throw new BffError(
            'invalid-response',
            `The Deployer API's ${what} response was not an array.`
        )
    }
    return value
}

export function optionalArray(value: unknown): readonly unknown[] {
    return Array.isArray(value) ? value : []
}

export function stringOrNull(value: unknown): string | null {
    return typeof value === 'string' ? value : null
}

export function numberOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function numberOr(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : fallback
}
