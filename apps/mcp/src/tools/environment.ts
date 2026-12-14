import { redactSecrets } from '../lib/redact'

import { optionalString } from './args'
import { requireArray, requireRecord, stringOrNull } from './shapes'
import { ToolInputError, type ToolDefinition } from './types'

/**
 * Secret values never leave the BFF: the contract masks them. A variable marked
 * non-secret is still passed through the MCP redactor, because a value that was
 * mislabeled must not become a credential leak.
 */
export const environmentListTool: ToolDefinition = {
    name: 'environment.list',
    title: 'List a service environment’s variables',
    description:
        'List the variables of one service environment. Secret values stay masked; non-secret values are redacted for credential-shaped text before they are returned.',
    inputSchema: {
        type: 'object',
        properties: {
            serviceId: {
                type: 'string',
                description: 'Service id.',
                minLength: 1,
                maxLength: 128,
            },
            environmentId: {
                type: 'string',
                description: 'Environment id.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['serviceId', 'environmentId'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
    },
    async handler(args, { sdk }) {
        const serviceId = optionalString(args, 'serviceId')
        const environmentId = optionalString(args, 'environmentId')
        if (serviceId === undefined || environmentId === undefined) {
            throw new ToolInputError(
                'serviceId and environmentId are required.'
            )
        }
        const view = requireRecord(
            await sdk.services.variables({
                params: { serviceId, environmentId },
            }),
            'service variables'
        )
        const variables = requireArray(view.variables, 'service variables').map(
            (variable) => {
                const record = requireRecord(variable, 'service variable')
                const isSecret = record.isSecret === true
                const raw =
                    typeof record.value === 'string' ? record.value : null
                return {
                    key: stringOrNull(record.key) ?? '',
                    isSecret,
                    value: isSecret
                        ? null
                        : raw === null
                          ? null
                          : redactSecrets(raw),
                    masked: stringOrNull(record.masked),
                    hasValue: record.hasValue === true,
                    description: stringOrNull(record.description),
                }
            }
        )
        return {
            project: view.project ?? null,
            environment: view.environment ?? null,
            variables,
            generatedAt: stringOrNull(view.generatedAt),
        }
    },
}
