import z from 'zod/v4'

import type { JsonValue } from '@deployer/agent-contracts'

import type { AgentClient } from '../client/agent-client'
import type { GetPromptResult, McpServer } from '@modelcontextprotocol/server'

function promptMessages(text: string): GetPromptResult {
    return {
        messages: [{ role: 'user', content: { type: 'text', text } }],
    }
}

function isJsonRecord(
    value: JsonValue | undefined
): value is Record<string, JsonValue> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isJsonArray(
    value: JsonValue | undefined
): value is readonly JsonValue[] {
    return Array.isArray(value)
}

function extractServiceName(result: Record<string, JsonValue>): string | null {
    const direct = result.name
    if (typeof direct === 'string' && direct.trim().length > 0) {
        return direct.trim()
    }
    const service = result.service
    if (isJsonRecord(service)) {
        const nested = service.name
        if (typeof nested === 'string' && nested.trim().length > 0) {
            return nested.trim()
        }
    }
    return null
}

/** Best effort: the prompt works with just the id when the lookup fails. */
async function lookupServiceName(
    client: AgentClient,
    serviceId: string
): Promise<string> {
    try {
        const output = await client.capabilities.invoke({
            capabilityId: 'services.get',
            arguments: { serviceId },
        })
        if (output.status !== 'completed') return serviceId
        return extractServiceName(output.result) ?? serviceId
    } catch {
        return serviceId
    }
}

function approvalItems(
    result: Record<string, JsonValue>
): readonly JsonValue[] | null {
    for (const key of ['items', 'data', 'approvals', 'pending']) {
        const candidate = result[key]
        if (isJsonArray(candidate)) return candidate
    }
    return null
}

export function registerPrompts(server: McpServer, client: AgentClient): void {
    server.registerPrompt(
        'deploy-service',
        {
            title: 'Plan a deployment',
            description:
                'Walk the agent through planning one deployment, showing the plan, and executing only after the operator confirms the exact planHash.',
            argsSchema: z.object({
                serviceId: z
                    .string()
                    .trim()
                    .min(1)
                    .describe('The service id to deploy.'),
                environment: z
                    .string()
                    .trim()
                    .min(1)
                    .optional()
                    .describe(
                        'Target environment id, name or slug (default production).'
                    ),
            }),
        },
        async ({ serviceId, environment }) => {
            const name = await lookupServiceName(client, serviceId)
            const target = environment ?? 'its default production environment'
            return promptMessages(
                [
                    `Plan a deployment of service ${name} (${serviceId}) to ${target}.`,
                    '',
                    '1. Call `deployer.describe_capability` for `deployments.trigger` to read its exact input schema, required permissions, risk and confirmation policy.',
                    '2. Call `deployer.invoke` for capability `deployments.trigger` WITHOUT `approve`, with the arguments its schema requires (at least the service id and target environment). It returns a plan, a summary and a `planHash`; nothing deploys.',
                    '3. Show the operator the plan summary, the target, the risk and the `planHash`, then wait.',
                    '4. Only after the operator explicitly confirms that exact plan, call `deployer.invoke` again with the same arguments, `approve: true` and the same `planHash`. Never invent or reuse a `planHash`.',
                    '5. Report the resulting release id and status. If the Agent API or runtime reports `awaiting_approval`, say the release is parked for approval: domain/runtime approval still applies and must never be auto-approved. This server has no approve or reject tool; approval decisions stay in the dashboard.',
                ].join('\n')
            )
        }
    )

    server.registerPrompt(
        'diagnose-release',
        {
            title: 'Diagnose a failed release',
            description:
                'Read the read-only diagnosis of a failed deployment and summarise findings, evidence and next actions.',
            argsSchema: z.object({
                releaseId: z
                    .string()
                    .trim()
                    .min(1)
                    .describe('The failed deployment (release) id to inspect.'),
            }),
        },
        ({ releaseId }) =>
            promptMessages(
                [
                    `Diagnose release ${releaseId}.`,
                    '',
                    `1. Call only \`deployer.invoke\` with capability \`deployments.diagnose\` and arguments \`{ "deploymentId": "${releaseId}" }\`. This read-only diagnosis is the \`deployments.diagnose\` Agent capability, which applies deterministic diagnosis rules to the deployment record and recent log tail.`,
                    '2. Report every finding with its severity, the evidence and the suggested next action. If the findings are empty, quote the `note` field instead of guessing a cause.',
                    '3. Read deployment logs only if they are useful for explaining a finding. Diagnosis never retries, rolls back or changes the deployment.',
                ].join('\n')
            )
    )

    server.registerPrompt(
        'review-approvals',
        {
            title: 'Review pending approvals',
            description:
                'List entries waiting for approval and summarise what a human still has to decide. It never approves or rejects.',
            argsSchema: z.object({}),
        },
        async () => {
            const output = await client.capabilities.invoke({
                capabilityId: 'approvals.list',
                arguments: {},
            })
            if (output.status !== 'completed') {
                throw new Error(
                    'approvals.list returned a plan instead of a result; review it through deployer.invoke.'
                )
            }
            const result = output.result
            const items = approvalItems(result)
            const total = result.total
            const count =
                typeof total === 'number' ? total : (items?.length ?? null)
            const header =
                count === null
                    ? 'Pending approvals returned by approvals.list:'
                    : `${String(count)} pending approval(s) returned by approvals.list.`
            return promptMessages(
                [
                    header,
                    JSON.stringify(items ?? result, null, 2),
                    '',
                    'Summarise each pending approval for the operator.',
                    'Do not approve or reject anything: decisions need the operator’s own identity and stay in the dashboard. This server has no approve or reject tool.',
                ].join('\n')
            )
        }
    )
}
