/**
 * Renders an untrusted setting value as text.
 *
 * Settings are stored as JSON, so a value can be an object or an array. `String(value)` would
 * show `[object Object]` for both; the JSON form is what the editor can round-trip.
 */
export function textValue(value: unknown): string {
    if (value === null || value === undefined) return ''
    if (typeof value === 'string') return value
    if (
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint'
    )
        return String(value)
    try {
        return JSON.stringify(value)
    } catch {
        return ''
    }
}
