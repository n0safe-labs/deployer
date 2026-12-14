export type PasskeySupport = 'available' | 'unsupported'

export function passkeySupport(
    scope: { PublicKeyCredential?: unknown } | null | undefined
): PasskeySupport {
    return scope?.PublicKeyCredential ? 'available' : 'unsupported'
}
