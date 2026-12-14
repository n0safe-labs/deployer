import { sha256Hex } from '@deployer/shared-utils/hash-node'

/** Anything a supervisor can be identified by: a plain key, or the fields that tell instances apart. */
export type SupervisorIdentifierInput =
    string | number | Record<string, unknown> | null | undefined

/**
 * The stable registry id of a supervisor: `base` alone for a single-instance supervisor, and
 * `base:<digest of the input>` for one of several instances, so each gets a distinct, deterministic id.
 */
export function supervisorIdentifier(
    base: string,
    input?: SupervisorIdentifierInput
): string {
    if (input === undefined || input === null) return base
    const serialized =
        typeof input === 'string' || typeof input === 'number'
            ? String(input)
            : JSON.stringify(
                  Object.entries(input).sort(([a], [b]) => a.localeCompare(b))
              )
    return `${base}:${sha256Hex(`${base}:${serialized}`).slice(0, 12)}`
}
