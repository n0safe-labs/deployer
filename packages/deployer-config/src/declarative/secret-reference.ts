import { createHash } from 'node:crypto'

/**
 * Secret-reference parsing and hashing for the CLI.
 *
 * The grammar is duplicated from the server contract on purpose: this package
 * has no dependency on `@deployer/project-contracts`, and a CLI that accepted a
 * different syntax than the server would produce a plan that cannot apply.
 * Both accept EXACTLY one lowercase segment (`secret://<name>`); a multi-segment
 * `secret://provider/key` belongs to an external provider and is rejected here.
 */

const SECRET_PREFIX = 'secret://'
const SECRET_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/

export type ParsedSecretReference = { readonly name: string }

export function parseSecretReference(
    value: unknown
): ParsedSecretReference | null {
    if (typeof value !== 'string' || !value.startsWith(SECRET_PREFIX)) {
        return null
    }
    const name = value.slice(SECRET_PREFIX.length)
    if (!SECRET_NAME.test(name)) return null
    return { name }
}

/**
 * SHA-256 of a secret value, hex.
 *
 * The CLI shows `ref` plus this hash so an operator can tell whether a value
 * rotated without ever printing the value. One-way by construction.
 */
export function hashSecretValue(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex')
}
