import { expect, signInWithPassword, test } from './fixtures/test'

/**
 * The critical flow a console change must not break: sign in, land on the service
 * inventory, then open the deployment ledger. Everything is driven through the real UI;
 * only the BFF is stubbed.
 */
test.describe('dashboard critical flow', () => {
    test('signs in, lists services and opens the release ledger', async ({
        page,
    }) => {
        await signInWithPassword(page)

        await expect(page).toHaveURL(/\/services$/)
        await expect(
            page.getByRole('heading', { name: 'Services', exact: true })
        ).toBeVisible()
        await expect(
            page.getByRole('link', { name: 'api-gateway', exact: true })
        ).toBeVisible()

        await page
            .getByRole('link', { name: 'Deployments', exact: true })
            .first()
            .click()

        await expect(page).toHaveURL(/\/releases$/)
        await expect(
            page.getByRole('heading', { name: 'Deployments', exact: true })
        ).toBeVisible()
        await expect(
            page.getByRole('link', { name: 'api-gateway', exact: true }).first()
        ).toBeVisible()
        await expect(
            page.getByText('Live', { exact: true }).first()
        ).toBeVisible()
    })
})

test.describe('phone navigation drawer', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('keeps focus inside the drawer and restores it on Escape', async ({
        page,
        dashboardApi,
    }) => {
        dashboardApi.authenticate()
        await page.goto('/services')

        const trigger = page.getByRole('button', { name: 'Open navigation' })
        await trigger.click()

        const dialog = page.getByRole('dialog', { name: 'Navigation' })
        await expect(dialog).toBeVisible()
        await expect(
            dialog.getByRole('link', { name: 'Deployer, home' })
        ).toBeFocused()

        await page.keyboard.press('Shift+Tab')
        await expect(
            dialog.getByRole('button', { name: 'Sign out' })
        ).toBeFocused()

        await page.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
        await expect(trigger).toBeFocused()
    })
})
