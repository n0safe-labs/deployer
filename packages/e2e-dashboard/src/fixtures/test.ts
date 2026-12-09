import { test as base, expect, type Page } from '@playwright/test'

import { installDashboardApi, type DashboardApi } from './api'

/**
 * The suite's base test. The API stub is `auto` so no spec can accidentally talk to a
 * real BFF (or to the dummy URL Next is configured with); tests that need a session call
 * `dashboardApi.authenticate()` before navigating.
 */
export const test = base.extend<{ dashboardApi: DashboardApi }>({
    dashboardApi: [
        async ({ page }, use) => {
            const api = await installDashboardApi(page)
            await use(api)
            await api.dispose()
        },
        { auto: true },
    ],
})

export { expect }

/** Fill the real sign-in form. Used by the critical-flow spec, not by the other tests. */
export async function signInWithPassword(
    page: Page,
    credentials: { email: string; password: string } = {
        email: 'ops@example.test',
        password: 'e2e-password',
    }
) {
    await page.goto('/signin?next=/services')
    await page.getByLabel(/Email/).fill(credentials.email)
    await page.getByLabel(/Password/).fill(credentials.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}
