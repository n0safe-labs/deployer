/**
 * Pure helpers the settings screens share.
 *
 * Kept free of React so they have a spec: a user agent and a role name are strings the
 * screens would otherwise each re-derive.
 */

/**
 * Describe a user agent in one short line ("Firefox on Linux").
 *
 * Deliberately coarse: the question is "which of my sign-ins is this", not analytics, and a full
 * parser would be a dependency for a string nobody reads twice.
 */
export function describeUserAgent(
    userAgent: string | null | undefined
): string {
    if (!userAgent) return 'Unknown device'
    const ua = userAgent.toLowerCase()

    const browser = ua.includes('edg/')
        ? 'Edge'
        : ua.includes('opr/') || ua.includes('opera')
          ? 'Opera'
          : ua.includes('firefox')
            ? 'Firefox'
            : ua.includes('chrome')
              ? 'Chrome'
              : ua.includes('safari')
                ? 'Safari'
                : 'Browser'

    const os = ua.includes('windows')
        ? 'Windows'
        : ua.includes('android')
          ? 'Android'
          : ua.includes('iphone') || ua.includes('ipad')
            ? 'iOS'
            : ua.includes('mac os')
              ? 'macOS'
              : ua.includes('linux')
                ? 'Linux'
                : ''

    return os ? `${browser} on ${os}` : browser
}

/** `superAdmin` and `platform-admin` read as "Super admin" and "Platform admin". */
export function roleLabel(role: string | null): string {
    if (role === null || role === '') return 'No platform role'
    const words = role
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[-_]+/g, ' ')
        .toLowerCase()
    return words.charAt(0).toUpperCase() + words.slice(1)
}

/** One line per code, for the backup-code block. */
export function codesText(codes: readonly string[]): string {
    return codes.join('\n')
}

/** The file name of the data export, stamped with the day. */
export function exportFileName(now: Date): string {
    return `deployer-account-${now.toISOString().slice(0, 10)}.json`
}

/** `"a, b"` or `"a\nb"` into a clean list: trimmed, no blanks. */
export function splitList(text: string): string[] {
    return text
        .split(/[\n,]/)
        .map((part) => part.trim())
        .filter((part) => part !== '')
}
