/**
 * The platform, as the journeys use it.
 *
 * Every function here is one real HTTP call (via `api.ts`) or a bounded wait on
 * the result. Keeping them out of the specs means a journey reads as the
 * journey — "create the project, deploy, push, roll back" — and a contract
 * change lands in one place instead of six.
 *
 * Routes are suffix-matched, never literal (`api.endpoint` explains why).
 */
import { apiURL, call, expectCall, signIn, type Session } from './api'
export type DeploymentStatus =
    | 'pending'
    | 'queued'
    | 'building'
    | 'deploying'
    | 'success'
    | 'failed'
    | 'cancelled'

export interface Project {
    id: string
    name: string
    ownerId: string
}

export interface Service {
    id: string
    projectId: string
    name: string
    builderId: string
    port: number | null
    environmentVariables: Record<string, string> | null
}

export interface Deployment {
    id: string
    serviceId: string
    status: DeploymentStatus
    environment: string
    domainUrl?: string | null
    containerName?: string | null
    commitSha?: string | null
    createdAt?: string
    executionPlan?: unknown
}

export interface ProjectDomain {
    id: string
    domain: string
    verificationStatus: string
    verificationMethod: string
    verificationToken: string
    dnsRecordChecked: boolean
}

export interface VerificationInstructions {
    method: string
    recordName: string
    recordValue: string
    instructions: string
}

/* ── sessions ──────────────────────────────────────────────────────────── */

export const adminSession = (): Promise<Session> =>
    signIn(adminEmail(), adminPassword())

/* eslint-disable turbo/no-undeclared-env-vars -- harness inputs */
export const adminEmail = (): string =>
    process.env.E2E_ADMIN_EMAIL ?? 'admin@deployer.localhost'
export const adminPassword = (): string => process.env.E2E_ADMIN_PASSWORD ?? ''
/* eslint-enable turbo/no-undeclared-env-vars */

/* ── projects ──────────────────────────────────────────────────────────── */

export async function createProject(
    session: Session,
    name = `journey-${String(Date.now())}`
): Promise<Project> {
    return expectCall<Project>('POST', /\/projects\/?$/, [200, 201], {
        session,
        body: { name, description: 'journey fixture' },
    })
}

export async function findProject(
    session: Session,
    id: string
): Promise<Project | null> {
    const result = await call<Project | null>('GET', /\/projects\/\{[^}]+\}$/, {
        session,
        params: { id },
    })
    return result.status === 200 ? result.body : null
}

/* ── services ──────────────────────────────────────────────────────────── */

/**
 * A service built from a git URL with a Dockerfile — the shape the create
 * wizard produces for "deploy this repo".
 */
export async function createServiceFromRepo(
    session: Session,
    options: {
        projectId: string
        name?: string
        cloneUrl: string
        branch?: string
        port?: number
        env?: Record<string, string>
    }
): Promise<Service> {
    return expectCall<Service>('POST', /\/services\/?$/, [200, 201], {
        session,
        body: {
            projectId: options.projectId,
            name: options.name ?? 'web',
            description: null,
            type: 'application',
            providerId: 'manual',
            providerConfig: {
                sourceUrl: options.cloneUrl,
                branch: options.branch ?? 'main',
                rootPath: '/',
                buildContext: '.',
                dockerfilePath: 'Dockerfile',
                autoSyncEnabled: false,
                webhookEnabled: true,
                authSecretRef: 'default',
            },
            builderId: 'manual',
            builderConfig: {
                strategy: 'recreate',
                networkMode: 'bridge',
                gracefulShutdownSeconds: 30,
                ports: [options.port ?? 80],
                args: [],
                volumeMounts: [],
                secretRefs: [],
            },
            port: options.port ?? 80,
            environmentVariables: options.env ?? null,
            healthCheckPath: '/health',
            healthCheckInterval: 10,
            healthCheckTimeout: 5,
            healthCheckRetries: 3,
            resourceLimits: null,
            deploymentRetention: null,
            traefikConfig: null,
            customDomains: null,
            metadata: null,
            isActive: true,
            parentId: null,
            parentPath: null,
            depth: 0,
        },
    })
}

export async function findService(
    session: Session,
    id: string
): Promise<Service | null> {
    const result = await call<Service | null>('GET', /\/services\/\{[^}]+\}$/, {
        session,
        params: { id },
    })
    return result.status === 200 ? result.body : null
}

export async function updateServiceEnv(
    session: Session,
    id: string,
    environmentVariables: Record<string, string>
): Promise<Service> {
    return expectCall<Service>('PATCH', /\/services\/\{[^}]+\}$/, [200], {
        session,
        params: { id },
        body: { environmentVariables },
    })
}

/* ── deployments ───────────────────────────────────────────────────────── */

export async function triggerDeployment(
    session: Session,
    options: {
        serviceId: string
        environment?: string
        source?: Record<string, unknown>
    }
): Promise<Deployment> {
    return expectCall<Deployment>(
        'POST',
        /\/deployments\/trigger$/,
        [200, 201, 202],
        {
            session,
            body: {
                serviceId: options.serviceId,
                environment: options.environment ?? 'production',
                ...(options.source === undefined
                    ? {}
                    : { source: options.source }),
            },
        }
    )
}

export async function findDeployment(
    session: Session,
    id: string
): Promise<Deployment | null> {
    const result = await call<Deployment | null>(
        'GET',
        /\/deployments\/\{[^}]+\}$/,
        { session, params: { id } }
    )
    return result.status === 200 ? result.body : null
}

export async function listDeployments(
    session: Session,
    query: Record<string, string | number | undefined> = {}
): Promise<Deployment[]> {
    const body = await expectCall<{ data?: Deployment[] } | Deployment[]>(
        'GET',
        /\/deployments\/?$/,
        [200],
        { session, query }
    )
    return Array.isArray(body) ? body : (body.data ?? [])
}

/** Poll until the run leaves the in-flight states; returns the terminal row. */
export async function waitForDeployment(
    session: Session,
    id: string,
    { timeoutMs = 180_000, intervalMs = 2_000 } = {}
): Promise<Deployment> {
    const deadline = Date.now() + timeoutMs
    let last: Deployment | null = null
    while (Date.now() < deadline) {
        last = await findDeployment(session, id)
        if (
            last !== null &&
            ['success', 'failed', 'cancelled'].includes(last.status)
        ) {
            return last
        }
        await new Promise((resolve) => setTimeout(resolve, intervalMs))
    }
    throw new Error(
        `deployment ${id} did not finish in ${String(timeoutMs)}ms (last status: ${last?.status ?? 'missing'})`
    )
}

export async function rollbackDeployment(
    session: Session,
    deploymentId: string,
    targetDeploymentId: string
): Promise<unknown> {
    return expectCall(
        'POST',
        /\/deployments\/\{[^}]+\}\/rollback$/,
        [200, 201, 202],
        {
            session,
            params: { id: deploymentId },
            body: { targetDeploymentId },
        }
    )
}

export async function cancelDeployment(
    session: Session,
    deploymentId: string
): Promise<unknown> {
    return expectCall(
        'POST',
        /\/deployments\/\{[^}]+\}\/cancel$/,
        [200, 201, 202],
        { session, params: { id: deploymentId } }
    )
}

export async function deploymentLogs(
    session: Session,
    deploymentId: string
): Promise<string> {
    const body = await expectCall<{ logs?: { message?: string }[] }>(
        'GET',
        /\/deployments\/\{[^}]+\}\/logs$/,
        [200],
        { session, params: { id: deploymentId } }
    )
    return (body.logs ?? []).map((line) => line.message ?? '').join('\n')
}

/* ── project domains ───────────────────────────────────────────────────── */

export async function addProjectDomain(
    session: Session,
    projectId: string,
    domain: string
): Promise<{
    projectDomain: ProjectDomain
    suggestions?: unknown
    verificationInstructions?: VerificationInstructions
}> {
    return expectCall('POST', /\/projects\/\{[^}]+\}\/domains$/, [200, 201], {
        session,
        params: { projectId },
        body: {
            domain,
            verificationMethod: 'txt_record',
            isPrimary: false,
            allowedSubdomains: [],
        },
    })
}

export async function listProjectDomains(
    session: Session,
    projectId: string
): Promise<ProjectDomain[]> {
    const body = await expectCall<ProjectDomain[] | { data: ProjectDomain[] }>(
        'GET',
        /\/projects\/\{[^}]+\}\/domains$/,
        [200],
        { session, params: { projectId } }
    )
    return Array.isArray(body) ? body : body.data
}

export async function verifyProjectDomain(
    session: Session,
    projectId: string,
    domainId: string
): Promise<{ success: boolean; status: string; message: string }> {
    return expectCall(
        'POST',
        /\/projects\/\{[^}]+\}\/domains\/\{[^}]+\}\/verify$/,
        [200, 201],
        { session, params: { projectId, domainId }, body: {} }
    )
}

/* ── cluster ───────────────────────────────────────────────────────────── */

export interface ClusterNode {
    id: string
    hostname: string
    role: string
    availability?: string
    status?: string
    labels?: Record<string, string>
}

export async function listClusterNodes(
    session: Session,
    includeDown = true
): Promise<ClusterNode[]> {
    return expectCall('GET', /\/cluster\/nodes$/, [200], {
        session,
        query: { includeDown },
    })
}

export async function drainNode(
    session: Session,
    nodeId: string
): Promise<ClusterNode> {
    return expectCall(
        'POST',
        /\/cluster\/nodes\/\{[^}]+\}\/drain$/,
        [200, 201],
        { session, params: { nodeId }, body: {} }
    )
}

export async function activateNode(
    session: Session,
    nodeId: string
): Promise<ClusterNode> {
    return expectCall(
        'POST',
        /\/cluster\/nodes\/\{[^}]+\}\/activate$/,
        [200, 201],
        { session, params: { nodeId }, body: {} }
    )
}

export async function demoteNode(
    session: Session,
    nodeId: string
): Promise<ClusterNode> {
    return expectCall(
        'POST',
        /\/cluster\/nodes\/\{[^}]+\}\/demote$/,
        [200, 201],
        { session, params: { nodeId }, body: {} }
    )
}

export async function removeNode(
    session: Session,
    nodeId: string,
    body: Record<string, unknown> = { force: true }
): Promise<unknown> {
    return expectCall(
        'POST',
        /\/cluster\/nodes\/\{[^}]+\}\/remove$/,
        [200, 201],
        { session, params: { nodeId }, body }
    )
}

export async function swarmConfig(session: Session): Promise<unknown> {
    return expectCall('GET', /\/cluster\/swarm-config$/, [200], { session })
}

/* ── members ───────────────────────────────────────────────────────────── */

export async function inviteCollaborator(
    session: Session,
    projectId: string,
    email: string,
    role: 'maintainer' | 'deployer' | 'member' = 'deployer'
): Promise<unknown> {
    return expectCall(
        'POST',
        /\/projects\/\{[^}]+\}\/collaborators$/,
        [200, 201],
        { session, params: { id: projectId }, body: { email, role } }
    )
}

export async function listCollaborators(
    session: Session,
    projectId: string
): Promise<{ userId: string; role: string; acceptedAt: string | null }[]> {
    const body = await expectCall<
        | { userId: string; role: string; acceptedAt: string | null }[]
        | {
              data: {
                  userId: string
                  role: string
                  acceptedAt: string | null
              }[]
          }
    >('GET', /\/projects\/\{[^}]+\}\/collaborators$/, [200], {
        session,
        params: { id: projectId },
    })
    return Array.isArray(body) ? body : body.data
}

/**
 * Platform invite (Better Auth `invite` plugin). Returns the token, which IS
 * the delivery mechanism — the product has no mail transport (`AUTH-015`).
 *
 * These are Better Auth plugin routes, so they are NOT in the oRPC
 * `/openapi.json`; they get a direct call with the session cookie.
 */
async function authPost(
    path: string,
    body: unknown,
    session?: Session
): Promise<{ status: number; body: unknown }> {
    const response = await fetch(`${apiURL()}/api/auth${path}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            origin: apiURL(),
            ...(session === undefined ? {} : { cookie: session.cookie }),
        },
        body: JSON.stringify(body),
    })
    const text = await response.text()
    return {
        status: response.status,
        body: text.length > 0 ? JSON.parse(text) : undefined,
    }
}

export async function createPlatformInvite(
    session: Session,
    email: string,
    role = 'operator'
): Promise<{ token: string; email: string; role: string }> {
    const response = await authPost('/invite/create', { email, role }, session)
    if (response.status !== 201 && response.status !== 200) {
        throw new Error(
            `invite/create -> HTTP ${String(response.status)}: ${JSON.stringify(response.body)}`
        )
    }
    return response.body as { token: string; email: string; role: string }
}

/** Spend the invite token: the account already exists, this sets its password. */
export async function acceptPlatformInvite(
    token: string,
    password: string,
    name = 'E2E Invited'
): Promise<void> {
    const response = await authPost('/invite/validate', {
        token,
        password,
        name,
    })
    if (response.status !== 201 && response.status !== 200) {
        throw new Error(
            `invite/validate -> HTTP ${String(response.status)}: ${JSON.stringify(response.body)}`
        )
    }
}

/* ── audit + approvals ─────────────────────────────────────────────────── */

export interface AuditRow {
    id: number
    action: string
    actorId: string | null
    targetId: string | null
    detail: Record<string, unknown>
}

export async function auditRows(
    session: Session,
    query: Record<string, string | number | undefined> = {}
): Promise<AuditRow[]> {
    const body = await expectCall<{ data: AuditRow[] }>(
        'GET',
        /\/audit$/,
        [200],
        { session, query }
    )
    return body.data
}

export async function auditCsv(session: Session): Promise<string> {
    const body = await expectCall<{ csv: string; rows: number }>(
        'GET',
        /\/audit\/export$/,
        [200],
        { session }
    )
    return body.csv
}

export async function approvals(
    session: Session,
    status = 'pending'
): Promise<{ id: string; permission: string; status: string }[]> {
    const body = await expectCall<{
        data: { id: string; permission: string; status: string }[]
    }>('GET', /\/approvals$/, [200], { session, query: { status } })
    return body.data
}
