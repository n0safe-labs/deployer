/** What a secret is replaced with in every message this module builds. */
export const REDACTED = '***'

/**
 * Remove secrets from a message.
 *
 * Two passes, because a secret reaches a message in two shapes: verbatim (the
 * admin password echoed by a tool) and embedded in a connection string
 * (`postgres://user:secret@host/db`). The first pass handles the values the
 * caller knows; the second catches any `//user:password@` userinfo, including a
 * URL the caller did not pass in.
 *
 * Longest secrets go first so a secret that contains a shorter one is removed
 * whole rather than leaving a tail.
 */
export function redactSecrets(
    text: string,
    secrets: readonly string[]
): string {
    const ordered = [
        ...new Set(secrets.filter((secret) => secret.length > 0)),
    ].sort((a, b) => b.length - a.length)
    let out = text
    for (const secret of ordered) out = out.split(secret).join(REDACTED)
    return out.replace(/\/\/[^\s/@:]*:[^\s/@]*@/g, `//${REDACTED}:${REDACTED}@`)
}

/**
 * The secrets of one install: the admin password and the database password in
 * both its raw and its percent-decoded form (a URL carries it encoded, a driver
 * error may print it decoded).
 */
export function secretsOf(input: {
    readonly adminPassword: string
    readonly databaseUrl: string
}): string[] {
    const secrets = [input.adminPassword]
    try {
        const { password } = new URL(input.databaseUrl)
        if (password.length > 0) {
            secrets.push(password)
            try {
                secrets.push(decodeURIComponent(password))
            } catch {
                // Not valid percent-encoding: the raw form is already listed.
            }
        }
    } catch {
        // Not a parseable URL: the userinfo pattern in `redactSecrets` still applies.
    }
    return secrets
}

/** A connection string that is safe to log: the password is replaced, the host stays. */
export function redactDatabaseUrl(url: string): string {
    try {
        const parsed = new URL(url)
        if (parsed.password.length > 0) parsed.password = REDACTED
        return parsed.toString()
    } catch {
        return redactSecrets(url, [])
    }
}
