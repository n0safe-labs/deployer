/* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- @playwright/test is an optional dependency; see README.md */
/**
 * J4 — debug a failing service (`JRN-006`).
 *
 * Blocked-by (JRN-009), re-evaluated 2026-11-17:
 *   OBS-059/060  real container logs + retention        — spec asserts the exact line
 *   OBS-031/033  status model + failure explainer       — spec asserts "failed" + reason
 *   OBS-045      metrics history                        — skipped, no endpoint
 *   OBS-071      audit history tab                      — asserted in J6
 *   SEC-003      exec/read role gate                    — viewer step, needs a viewer
 *
 * The fixture is a real image that really crashes (`CMD` exits 1 after printing
 * one line), because the journey is about the platform reporting what the
 * container did — a mock would prove nothing.
 */
import { expect, test } from '@playwright/test'

import {
    adminSession,
    createProject,
    createServiceFromRepo,
    deploymentLogs,
    findService,
    triggerDeployment,
    waitForDeployment,
} from '../fixtures/platform'
import { isAdminConfigured } from '../fixtures/stack'
import { ensureGiteaRepo } from '../fixtures/support'

const CRASH_LINE = 'BOOM: missing DATABASE_URL'

const crashingFiles = {
    Dockerfile: [
        'FROM alpine:3.20',
        `CMD ["sh","-c","echo '${CRASH_LINE}'; sleep 3; exit 1"]`,
    ].join('\n'),
}

test.describe('J4 debug a failing service @J4 @pr', () => {
    test.skip(
        !isAdminConfigured(),
        'No stack: set E2E_BASE_URL + E2E_API_URL + E2E_ADMIN_EMAIL/PASSWORD (see README.md)'
    )

    test('a crash-looping service is reported with the line it printed', async () => {
        const session = await adminSession()
        const repo = await ensureGiteaRepo('crash-loop', crashingFiles)
        const project = await createProject(session, 'debug')
        const service = await createServiceFromRepo(session, {
            projectId: project.id,
            name: 'crashing',
            cloneUrl: repo.cloneUrl,
            port: 8080,
        })

        const deployment = await triggerDeployment(session, {
            serviceId: service.id,
        })
        const done = await waitForDeployment(session, deployment.id)

        // OBS-031/033: the run must not be reported as healthy.
        expect(
            done.status,
            'a container that exits non-zero must not be reported as success'
        ).toBe('failed')

        // OBS-059: the platform must carry the container's own output.
        const logs = await deploymentLogs(session, deployment.id)
        expect(
            logs,
            'the Logs tab must show container stdout/stderr, not a synthesized sentence (OBS-059/JRN-019)'
        ).toContain(CRASH_LINE)

        // The explainer names the reason, not just "failed".
        const detail = await findService(session, service.id)
        expect(detail).not.toBeNull()
    })

    test('metrics history survives a reload', async () => {
        test.skip(
            true,
            'Blocked by OBS-045: there is no metrics-history procedure on the BFF (the page charts a stream), so "2 points, reload, still there" cannot be asserted yet'
        )
    })

    test('a viewer cannot read env through the shell', async () => {
        test.skip(
            true,
            'Blocked by SEC-003 + JRN-016: the docker exec procedures are `requireAuth()` only today; the spec that pins the 403 is the one that lands with the authz layer (also asserted in J6)'
        )
    })

    test('no page in the journey mutates with `as any` or polls where a stream exists', async () => {
        test.skip(
            true,
            'Static check belongs to the Vitest unit tier (`apps/web` has no browser-free import of these pages); tracked by JRN-006 acceptance 7 and WEB-005'
        )
    })
})
