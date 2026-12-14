import { tools } from '../tools/index'

import type { ToolContext } from '../tools/types'

export type ResourceDefinition = {
    readonly uri: string
    readonly name: string
    readonly title: string
    readonly description: string
    readonly mimeType: string
    readonly read: (context: ToolContext) => Promise<unknown>
}

export type ResourceTemplateDefinition = {
    readonly uriTemplate: string
    readonly name: string
    readonly title: string
    readonly description: string
    readonly mimeType: string
    readonly read: (
        context: ToolContext,
        params: Readonly<Record<string, string>>
    ) => Promise<unknown>
}

export type PromptArgument = {
    readonly name: string
    readonly title: string
    readonly description: string
    readonly required: boolean
}

export type PromptDefinition = {
    readonly name: string
    readonly title: string
    readonly description: string
    readonly arguments: readonly PromptArgument[]
    readonly build: (
        args: Readonly<Record<string, string>>,
        context: ToolContext
    ) => Promise<string>
}

const json = (value: unknown): string => JSON.stringify(value, null, 2)

export const resources: readonly ResourceDefinition[] = [
    {
        uri: 'deployer://projects',
        name: 'projects',
        title: 'Projects',
        description:
            'The projects the configured token can see, as the BFF project list returns them.',
        mimeType: 'application/json',
        read: ({ sdk }) =>
            sdk.projects.list({ query: { limit: 50, offset: 0 } }),
    },
    {
        uri: 'deployer://platform/health',
        name: 'platform-health',
        title: 'Platform health',
        description:
            'The full platform readiness roll-up when the configured token is accepted; otherwise the public platform status.',
        mimeType: 'application/json',
        read: async ({ sdk, bff }) => {
            try {
                return await sdk.platform.health({})
            } catch {
                return bff.getJson('/health/status')
            }
        },
    },
    {
        uri: 'deployer://platform/metrics',
        name: 'platform-metrics',
        title: 'Operational summary',
        description:
            'Deployment, queue, inventory, fleet, backup, certificate, token, SLO and alert counts.',
        mimeType: 'application/json',
        read: ({ sdk }) => sdk.metrics.summary({}),
    },
    {
        uri: 'deployer://approvals',
        name: 'pending-approvals',
        title: 'Pending approvals',
        description:
            'Releases waiting for an approval decision. Reading this resource never decides one.',
        mimeType: 'application/json',
        read: ({ sdk }) => sdk.releases.approvals({}),
    },
    {
        uri: 'deployer://tools',
        name: 'tool-catalog',
        title: 'MCP tool catalog',
        description:
            'Every tool this server advertises, with its annotations and input schema.',
        mimeType: 'application/json',
        read: () =>
            Promise.resolve(
                tools.map((tool) => ({
                    name: tool.name,
                    title: tool.title,
                    description: tool.description,
                    annotations: tool.annotations,
                    inputSchema: tool.inputSchema,
                }))
            ),
    },
]

export const resourceTemplates: readonly ResourceTemplateDefinition[] = [
    {
        uriTemplate: 'deployer://projects/{projectId}',
        name: 'project',
        title: 'One project',
        description:
            'A project with its services, environments, domains and the sections that could not be read.',
        mimeType: 'application/json',
        read: ({ sdk }, params) =>
            sdk.projects.get({
                params: { projectId: required(params, 'projectId') },
            }),
    },
    {
        uriTemplate: 'deployer://releases/{releaseId}',
        name: 'release',
        title: 'One release',
        description:
            'A deployment (release) with its phases, approval, rollback history and verification.',
        mimeType: 'application/json',
        read: ({ sdk }, params) =>
            sdk.releases.get({ params: { id: required(params, 'releaseId') } }),
    },
    {
        uriTemplate: 'deployer://release-sets/{releaseSetId}',
        name: 'release-set',
        title: 'One release set',
        description:
            'A release set with its ordered waves, members and progress.',
        mimeType: 'application/json',
        read: ({ sdk }, params) =>
            sdk.releases.getSet({
                params: { releaseSetId: required(params, 'releaseSetId') },
            }),
    },
    {
        uriTemplate: 'deployer://databases/{databaseId}',
        name: 'database',
        title: 'One managed database',
        description:
            'A managed database by id. The one-time connection string is never included.',
        mimeType: 'application/json',
        read: ({ sdk }, params) =>
            sdk.databases.findById({
                params: { id: required(params, 'databaseId') },
            }),
    },
]

export const prompts: readonly PromptDefinition[] = [
    {
        name: 'deploy-service',
        title: 'Plan a deployment',
        description:
            'Walk the agent through planning one deployment, showing the plan, and executing only after the operator confirms the exact planHash.',
        arguments: [
            {
                name: 'serviceId',
                title: 'Service id',
                description: 'The service to deploy.',
                required: true,
            },
            {
                name: 'environment',
                title: 'Environment',
                description:
                    'Target environment id, name or slug (default production).',
                required: false,
            },
        ],
        async build(args, { sdk }) {
            const serviceId = required(args, 'serviceId')
            const environment = args.environment?.trim()
            const view = await sdk.services
                .get({ params: { serviceId } })
                .catch(() => null)
            const name = view?.service.name ?? serviceId
            return [
                `Plan a deployment of service ${name} (${serviceId})${environment === undefined ? ' to its default production environment' : ` to ${environment}`}.`,
                '',
                '1. Call `deployments.trigger` WITHOUT `approve`. It reads target facts and returns a plan with a summary and a `planHash`; no release starts.',
                '2. Show the operator the summary, the target service and environment, and the planHash.',
                '3. Only after the operator explicitly confirms that exact plan, call `deployments.trigger` again with the same arguments, `approve: true` and the same `planHash`.',
                '4. Report the resulting release id and status. If the status is `awaiting_approval`, say the runtime parked it; approvals stay in the dashboard and must not be decided here.',
                'Never invent or reuse a planHash, and never retry a write on your own.',
            ].join('\n')
        },
    },
    {
        name: 'diagnose-release',
        title: 'Diagnose a failed release',
        description:
            'Read the deterministic diagnosis of a failed deployment and summarise findings, evidence and next actions.',
        arguments: [
            {
                name: 'releaseId',
                title: 'Release id',
                description: 'The failed deployment (release) to inspect.',
                required: true,
            },
        ],
        build(args) {
            return Promise.resolve(
                [
                    `Diagnose release ${required(args, 'releaseId')}.`,
                    '',
                    '1. Call `deployments.diagnose` with that id. It is read-only: it never retries or rolls back.',
                    '2. Report every finding with its severity, the evidence that matched and the suggested next actions.',
                    '3. If `findings` is empty, quote the `note` instead of guessing a cause.',
                    '4. Read `deployments.logs` for the same id only if the diagnosis names a log phase worth expanding.',
                ].join('\n')
            )
        },
    },
    {
        name: 'review-approvals',
        title: 'Review pending approvals',
        description:
            'List releases waiting for approval and summarise what a human still has to decide. It never approves or rejects.',
        arguments: [],
        async build(_args, { sdk }) {
            const page = await sdk.releases.approvals({})
            return [
                `${String(page.items.length)} release(s) are waiting for an approval decision.`,
                json(page.items),
                '',
                'Summarise each request: service, environment, who asked, progress toward the required approvals and expiry.',
                'Do not approve or reject. Those decisions require the operator’s own identity and step-up proof and stay in the dashboard.',
            ].join('\n')
        },
    },
]

export const promptsByName: ReadonlyMap<string, PromptDefinition> = new Map(
    prompts.map((prompt) => [prompt.name, prompt])
)

function required(args: Readonly<Record<string, string>>, key: string): string {
    const value = args[key]?.trim()
    if (value === undefined || value.length === 0) {
        throw new Error(`${key} is required.`)
    }
    return value
}

/** Match a concrete URI against a template, returning its named parameters. */
export function matchTemplate(
    uri: string,
    template: ResourceTemplateDefinition
): Readonly<Record<string, string>> | null {
    const pattern = template.uriTemplate
        .split('/')
        .map((segment) =>
            segment.startsWith('{') && segment.endsWith('}')
                ? `(?<${segment.slice(1, -1)}>[^/]+)`
                : segment.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
        )
        .join('/')
    const match = new RegExp(`^${pattern}$`, 'u').exec(uri)
    if (match === null) return null
    const params: Record<string, string> = {}
    for (const [key, value] of Object.entries(match.groups ?? {})) {
        params[key] = decodeURIComponent(value)
    }
    return params
}
