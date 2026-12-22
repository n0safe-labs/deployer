import { installApprovalStub } from './fixtures/approval'
import { expectNoSeriousViolations } from './fixtures/axe'
import { expect, test } from './fixtures/test'

/**
 * Automated accessibility checks for the dashboard's key routes and dialogs.
 *
 * axe-core proves the WCAG A/AA rules it can evaluate in a real browser (names, roles,
 * labels, contrast, structure, ARIA wiring). It does not replace the manual keyboard and
 * screen-reader review in `docs/design/accessibility.md`; it guards the parts that must
 * never regress once a screen or overlay is rendered.
 *
 * The threshold is zero serious or critical violations (`expectNoSeriousViolations`).
 */

test.describe('accessibility (axe-core, WCAG 2 A/AA)', () => {
    test('sign-in page has no serious or critical violations', async ({
        page,
    }) => {
        await page.goto('/signin')
        await expect(
            page.getByRole('heading', { name: 'Sign in', exact: true })
        ).toBeVisible()
        await expectNoSeriousViolations(page)
    })

    test('device approval page has no serious or critical violations', async ({
        page,
    }) => {
        await page.goto('/device')
        await expect(
            page.getByRole('heading', {
                name: 'Sign in to approve the CLI',
                exact: true,
            })
        ).toBeVisible()
        await expectNoSeriousViolations(page)
    })

    test('services route has no serious or critical violations', async ({
        page,
        dashboardApi,
    }) => {
        dashboardApi.authenticate()
        await page.goto('/services')
        await expect(
            page.getByRole('heading', { name: 'Services', exact: true })
        ).toBeVisible()
        await expect(
            page.getByRole('link', { name: 'api-gateway', exact: true })
        ).toBeVisible()
        await expectNoSeriousViolations(page)
    })

    test('releases route has no serious or critical violations', async ({
        page,
        dashboardApi,
    }) => {
        dashboardApi.authenticate()
        await page.goto('/releases')
        await expect(
            page.getByRole('heading', { name: 'Deployments', exact: true })
        ).toBeVisible()
        await expect(
            page.getByRole('link', { name: 'api-gateway', exact: true }).first()
        ).toBeVisible()
        await expectNoSeriousViolations(page)
    })

    test('approvals route has no serious or critical violations', async ({
        page,
        dashboardApi,
    }) => {
        dashboardApi.authenticate()
        await page.goto('/approvals')
        await expect(
            page.getByRole('heading', { name: 'Approvals', exact: true })
        ).toBeVisible()
        await expect(
            page.getByText('No deployment is waiting for a decision')
        ).toBeVisible()
        await expectNoSeriousViolations(page)
    })

    test('command palette opened with ⌘K has no serious or critical violations', async ({
        page,
        dashboardApi,
    }) => {
        dashboardApi.authenticate()
        await page.goto('/services')
        await expect(
            page.getByRole('heading', { name: 'Services', exact: true })
        ).toBeVisible()

        await page.keyboard.press(
            process.platform === 'darwin' ? 'Meta+k' : 'Control+k'
        )
        const dialog = page.getByRole('dialog', { name: 'Command palette' })
        await expect(dialog).toBeVisible()
        await expectNoSeriousViolations(page, '[role="dialog"]')
    })

    test('approval decision sheet has no serious or critical violations', async ({
        page,
        dashboardApi,
    }) => {
        dashboardApi.authenticate()
        await installApprovalStub(page)
        await page.goto('/approvals')
        await expect(
            page.getByRole('heading', { name: 'Approvals', exact: true })
        ).toBeVisible()

        await page.getByRole('button', { name: 'Review approval' }).click()
        const dialog = page.getByRole('dialog', {
            name: 'Approve deployment of api-gateway in production',
        })
        await expect(dialog).toBeVisible()
        await expectNoSeriousViolations(page, '[role="dialog"]')
    })
})

test.describe('phone navigation drawer accessibility', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('navigation drawer has no serious or critical violations', async ({
        page,
        dashboardApi,
    }) => {
        dashboardApi.authenticate()
        await page.goto('/services')
        await expect(
            page.getByRole('heading', { name: 'Services', exact: true })
        ).toBeVisible()

        await page.getByRole('button', { name: 'Open navigation' }).click()
        await expect(
            page.getByRole('dialog', { name: 'Navigation' })
        ).toBeVisible()
        await expectNoSeriousViolations(
            page,
            '[role="dialog"][aria-label="Navigation"]'
        )
    })
})
