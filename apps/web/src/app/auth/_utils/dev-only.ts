/**
 * Development-only conveniences: demo credentials.
 *
 * Seeded demo credentials require an explicit opt-in.
 *
 * `NODE_ENV` is not enough: a staging build run with `NODE_ENV=development`
 * would advertise the default admin password. The flag has to be set on
 * purpose, and the seeded account only exists in development anyway.
 */
export function demoCredentialsEnabled(
    flag: string | undefined = process.env.NEXT_PUBLIC_SHOW_DEV_CREDENTIALS
): boolean {
    return flag === '1' || flag === 'true'
}
