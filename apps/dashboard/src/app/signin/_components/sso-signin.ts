/**
 * Where a SAML provider's SP-initiated login lives.
 *
 * Better Auth's SAML plugin serves `/api/auth/sso/saml/:providerId/login`; the dashboard reaches
 * the API through its own `/api` proxy: `/api/api/auth/...` is rewritten to `/api/auth/...`
 * upstream. `signIn.social` only knows the generic-OAuth providers, so this branch is a browser
 * navigation, not an RPC.
 */
export function ssoSignInHref(
    provider: { readonly providerId: string; readonly kind: string },
    destination: string,
    origin: string
): string | null {
    if (provider.kind !== 'saml') return null
    return `/api/api/auth/sso/saml/${encodeURIComponent(provider.providerId)}/login?redirect=${encodeURIComponent(origin + destination)}`
}
