/**
 * The setup host of this install, derived from the console's own host.
 *
 * The platform's hostname grammar is `api|web|setup.<domain>`
 * (`apps/api/.../hostname.service.ts`), and setup is served on
 * `setup.<domain>` while it runs. The web app therefore reaches the wizard by
 * swapping the first label, which is exact for every host the platform itself
 * prints.
 *
 * A host that is not the platform's `web.*` name (an operator's own reverse
 * proxy, a tunnelled name) is NOT guessed at: the caller renders the address the
 * installer printed instead of sending someone to a hostname that may not exist.
 */
export function setupOriginFromHost(
    host: string | null,
    forwardedProto: string | null
): string | null {
    if (host === null) return null

    const hostname = host.split(':')[0]
    if (!hostname?.startsWith('web.')) return null

    const scheme =
        forwardedProto === 'https' || forwardedProto === 'http'
            ? forwardedProto
            : hostname.endsWith('.localhost')
              ? 'http'
              : 'https'

    return `${scheme}://setup.${hostname.slice('web.'.length)}`
}
