/**
 * J3 — custom domain end to end (NET-100).
 *
 * The journey as the operator walks it: add a domain, read the DNS instructions, see it verify, see the
 * certificate issue, fetch it over HTTPS, then remove it — plus the negative cases (a platform host cannot be
 * claimed, a domain whose TXT never appears never verifies) and the provider variant and the viewer refusal.
 *
 * Hard blockers before this leaves `test.fixme` (header rule, JRN-009):
 *   - NET-103 fixtures: Pebble ACME + challenge server, the scriptable authoritative DNS and `mock-cloudflare`.
 *   - The stack must be reachable (`E2E_BASE_URL`) and signed in; see README.md.
 * Selectors follow the network Domains page: heading `Domains`, button `Add domain`, dialog `Add a domain`, and the
 * manual form's `Domain` field.
 *
 * Tags: @J3 @pr.
 */
import { expect, test } from '@playwright/test'

import { isStackConfigured } from '../fixtures/stack'

const DOMAIN = 'j3-e2e.example.test'

test.describe('custom domain @J3 @pr', () => {
    test.skip(
        !isStackConfigured(),
        'No stack: set E2E_BASE_URL (see src/e2e/playwright/README.md)'
    )

    test('adds a domain and shows its verification instructions', async ({
        page,
    }) => {
        await page.goto('/dashboard/network/domains')
        await expect(
            page.getByRole('heading', { name: 'Domains' })
        ).toBeVisible()
        await page.getByRole('button', { name: 'Add domain' }).first().click()
        await expect(
            page.getByRole('dialog', { name: 'Add a domain' })
        ).toBeVisible()
        await page.getByLabel('Domain').fill(DOMAIN)
        await page.getByRole('button', { name: 'Add domain' }).click()
        // The instructions panel names the TXT record to create; it is the contract NET-094 pins.
        await expect(
            page.getByText(/TXT|verification record/i).first()
        ).toBeVisible()
    })

    test.fixme(
        'verifies within the polling window once the TXT record exists',
        async () => {
            // Needs NET-103: scriptable authoritative DNS so the test can publish the TXT record.
        }
    )

    test.fixme(
        'issues a certificate and serves the domain over HTTPS',
        async () => {
            // Needs NET-103: Pebble plus host-resolver rules so DOMAIN resolves to the stack.
        }
    )

    test.fixme('redirects plain HTTP to HTTPS', async () => {
        // Needs NET-103 (Pebble) and the public lane on a real entrypoint.
    })

    test('refuses to claim a platform hostname', async ({ page }) => {
        await page.goto('/dashboard/network/domains')
        await page.getByRole('button', { name: 'Add domain' }).first().click()
        await page.getByLabel('Domain').fill('api.deployer.localhost')
        await page.getByRole('button', { name: 'Add domain' }).click()
        // Reserved hosts are refused server-side; the dialog surfaces the error rather than creating a row.
        await expect(
            page.getByText(/reserved|not available|cannot be used/i).first()
        ).toBeVisible()
    })

    test.fixme('a domain whose TXT never appears never verifies', async () => {
        // Needs NET-103 (DNS fixture) to assert the never-verified state after the retry window.
    })

    test.fixme('removal stops serving the domain', async () => {
        // Needs NET-103 (Pebble + DNS) so serving is observable before removal.
    })

    test.fixme(
        'the provider variant creates the records for the operator',
        async () => {
            // Needs NET-103 (mock-cloudflare) and NET-017 DNS automation.
        }
    )

    test.fixme('a viewer cannot change domains', async () => {
        // Needs a seeded viewer account and the JRN-001 stack fixture (sign-in per role).
    })
})
