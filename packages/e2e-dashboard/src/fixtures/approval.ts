import type { Page } from '@playwright/test'

/**
 * A pending approval read for the accessibility spec.
 *
 * The shared dashboard stub answers `/api/releases/approvals` with an empty queue, so the
 * approval decision sheet has nothing to open. These routes are registered after the auto
 * `dashboardApi` fixture (Playwright matches the newest route first) and add exactly one
 * pending approval plus its release detail, leaving the shared fixtures untouched.
 */

const AT = '2026-01-01T00:00:00.000Z'
const EXPIRES_AT = '2026-01-02T00:00:00.000Z'
// Contract ids are UUIDs; keep the seeded ids valid so the client's input schemas accept them.
const RELEASE_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '22222222-2222-4222-8222-222222222222'

const APPROVAL = {
    id: 'approval-e2e',
    status: 'pending',
    requestedBy: 'user-approver',
    requestedByName: 'Ada Lovelace',
    requestedByYou: false,
    canApprove: true,
    requiredRole: 'maintainer',
    requiredApprovals: 2,
    approvals: 1,
    rejected: false,
    canBreakGlass: false,
    votes: [],
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    comment: null,
    expiresAt: EXPIRES_AT,
    createdAt: AT,
}

const PENDING_APPROVAL = {
    id: APPROVAL.id,
    releaseId: RELEASE_ID,
    serviceName: 'api-gateway',
    environment: 'production',
    requestedByName: 'Ada Lovelace',
    requestedByYou: false,
    canApprove: true,
    requiredRole: 'maintainer',
    requiredApprovals: 2,
    approvals: 1,
    createdAt: AT,
    expiresAt: EXPIRES_AT,
}

const RELEASE_DETAIL = {
    id: RELEASE_ID,
    name: 'api-gateway-1',
    serviceId: SERVICE_ID,
    serviceName: 'api-gateway',
    projectId: 'project-e2e',
    projectName: 'Platform',
    environment: 'production',
    status: 'awaiting_approval',
    source: 'github',
    branch: 'main',
    commit: '0123456789abcdef0123456789abcdef01234567',
    pullRequestNumber: null,
    fileName: null,
    image: null,
    imageDigest: null,
    domainUrl: 'https://api.deployer.test',
    accessUrl: null,
    triggeredBy: 'user-e2e',
    createdAt: AT,
    finishedAt: null,
    durationMs: null,
    progressPercent: 50,
    summary: null,
    inFlight: false,
    canCancel: false,
    canRetry: false,
    repositoryUrl: null,
    healthCheckUrl: null,
    errorMessage: null,
    etaSeconds: null,
    containerId: null,
    phases: [],
    approval: APPROVAL,
    canary: null,
    rollbackTargets: [],
    rollbacks: [],
    verification: null,
    securityScan: null,
    autoRollback: null,
    comparison: null,
    commitMeta: null,
    notChecked: [],
    generatedAt: AT,
}

function json(body: unknown) {
    return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    }
}

/** Install the pending approval queue and its release detail before navigation. */
export async function installApprovalStub(page: Page): Promise<void> {
    await page.route('**/api/releases/approvals', (route) =>
        route.fulfill(
            json({ items: [PENDING_APPROVAL], notChecked: [], generatedAt: AT })
        )
    )
    const detail = json(RELEASE_DETAIL)
    await page.route(`**/api/releases/run/${RELEASE_ID}`, (route) =>
        route.fulfill(detail)
    )
}
