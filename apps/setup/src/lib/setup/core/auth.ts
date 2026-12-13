import { createAuthClientFactory } from '@deployer/auth/client'

/**
 * Better Auth client for the wizard's last step.
 *
 * The wizard is PRE-AUTH, but its final step signs in the admin that onboarding just created, so
 * this client exists for that one call. `basePath: "/api/auth"` with credentials and NO `baseURL`:
 * the request resolves against the origin that served the page (`setup.<host>`), where the Route
 * Handler forwards it to the API. That is what keeps the session cookie valid after the handover,
 * when the browser moves to the dashboard on the same registrable domain.
 *
 * Better Auth returns `{ data, error }` and does NOT throw, so the failure is turned into a thrown
 * Error here.
 */
export const auth: ReturnType<typeof createAuthClientFactory> =
    createAuthClientFactory({
        basePath: '/api/auth',
        fetchOptions: { credentials: 'include' },
    })

export async function signInWithEmail(input: {
    email: string
    password: string
}): Promise<unknown> {
    const result = await auth.signIn.email(input)
    if (result.error) {
        throw new Error(result.error.message ?? 'Sign in failed')
    }
    return result.data
}
