import z from 'zod/v4'

import { oc } from '@orpc/contract'
import {
    serviceSettingsExplainSchema,
    serviceSettingsImpactSchema,
    serviceSettingsViewSchema,
} from '@deployer/project-contracts'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { serviceSchedulesContract } from './schedules'
import {
    projectAckSchema,
    projectCreatedSchema,
    projectEnvironmentRowSchema,
    projectServiceDomainAttachInputSchema,
    projectServiceDomainAttachedSchema,
    projectServiceCreateInputSchema,
    projectServiceUpdateInputSchema,
    projectServiceViewSchema,
    projectVariableCreateInputSchema,
    projectVariableUpdateInputSchema,
    projectVariablesViewSchema,
} from './service-schemas'

/**
 * Services, addressed by their own id.
 *
 * The groups tree is the navigation, so a service page never needs the legacy project id in its
 * address. The BFF resolves the project behind the service's group when it calls the owning
 * service. Project-level screens that still exist during the migration keep their own namespace
 * until they move here or into the tree.
 */

export const serviceIdSchema = z.uuid()

export const serviceCreateInputSchema = projectServiceCreateInputSchema.extend({
    /** The group the service lives in; the BFF resolves the project behind it. */
    groupId: z.uuid(),
})

const serviceOps = standard.zod(projectServiceViewSchema, 'services')

export const serviceGetContract = serviceOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) => b.params((p) => p`/services/${p('serviceId', serviceIdSchema)}`))
    .output(projectServiceViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceCreateOps = standard.zod(projectCreatedSchema, 'servicesCreate')
export const serviceCreateContract = serviceCreateOps
    .create()
    .path('/services')
    .input((b) => b.body(serviceCreateInputSchema))
    .output(projectCreatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceUpdateOps = standard.zod(projectAckSchema, 'servicesUpdate')
export const serviceUpdateContract = serviceUpdateOps
    .patch({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) =>
        b
            .params((p) => p`/services/${p('serviceId', serviceIdSchema)}`)
            .body(projectServiceUpdateInputSchema)
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceRemoveContract = serviceUpdateOps
    .delete({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) => b.params((p) => p`/services/${p('serviceId', serviceIdSchema)}`))
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceEnvironmentsSchema = z.object({
    environments: z.array(projectEnvironmentRowSchema),
})

const serviceEnvironmentsOps = standard.zod(serviceEnvironmentsSchema, 'servicesEnvironments')
export const serviceEnvironmentsContract = serviceEnvironmentsOps
    .read({ idFieldName: 'serviceId', idSchema: serviceIdSchema })
    .input((b) => b.params((p) => p`/services/${p('serviceId', serviceIdSchema)}/environments`))
    .output(serviceEnvironmentsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceVariablesOps = standard.zod(projectVariablesViewSchema, 'servicesVariables')
export const serviceVariablesContract = serviceVariablesOps
    .read({ idFieldName: 'environmentId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables`
        )
    )
    .output(projectVariablesViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceVariableWriteOps = standard.zod(projectAckSchema, 'servicesVariableWrite')

/** Add, change or remove one environment variable of a service, through the service's project. */
export const serviceVariableCreateContract = serviceVariableWriteOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables`
            )
            .body(projectVariableCreateInputSchema)
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceVariableUpdateContract = serviceVariableWriteOps
    .patch({ idFieldName: 'variableId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables/${p('variableId', z.uuid())}`
            )
            .body(projectVariableUpdateInputSchema)
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceVariableRemoveContract = serviceVariableWriteOps
    .delete({ idFieldName: 'variableId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/environments/${p('environmentId', z.uuid())}/variables/${p('variableId', z.uuid())}`
        )
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceDomainOps = standard.zod(projectServiceDomainAttachedSchema, 'servicesDomainAttach')
export const serviceAttachDomainContract = serviceDomainOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/services/${p('serviceId', serviceIdSchema)}/domains`)
            .body(projectServiceDomainAttachInputSchema)
    )
    .output(projectServiceDomainAttachedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceDetachDomainContract = serviceUpdateOps
    .delete({ idFieldName: 'mappingId', idSchema: z.uuid() })
    .input((b) =>
        b.params(
            (p) =>
                p`/services/${p('serviceId', serviceIdSchema)}/domains/${p('mappingId', z.uuid())}`
        )
    )
    .output(projectAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceSettingsContract = standard
    .zod(serviceSettingsViewSchema, 'serviceSettings')
    .read({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .summary('Read a service settings with provenance')
    .input((b) =>
        b
            .params((p) => p`/services/${p('serviceId', z.uuid())}/settings`)
            .query(z.object({ environmentKind: z.string().optional() }))
    )
    .output(serviceSettingsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceSettingsPatchContract = standard
    .zod(serviceSettingsViewSchema, 'serviceSettingsPatch')
    .patch({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .summary('Change service settings (validated, etag-guarded)')
    .input((b) =>
        b.params((p) => p`/services/${p('serviceId', z.uuid())}/settings`).body(
            z.object({
                set: z.record(z.string(), z.unknown()).default({}),
                unset: z.array(z.string()).default([]),
                environmentKind: z.string().optional(),
                expectedEtag: z.string().optional(),
            })
        )
    )
    .output(serviceSettingsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceSettingsExplainContract = standard
    .zod(serviceSettingsExplainSchema, 'serviceSettingsExplain')
    .read({ idFieldName: 'serviceId', idSchema: z.uuid() })
    .summary('Explain why a setting has its value')
    .input((b) =>
        b
            .params((p) => p`/services/${p('serviceId', z.uuid())}/settings/explain`)
            .query(
                z.object({
                    key: z.string().min(1),
                    environmentKind: z.string().optional(),
                })
            )
    )
    .output(serviceSettingsExplainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export type ServiceSettingsImpactView = z.output<
    typeof serviceSettingsImpactSchema
>

export const serviceSettingsImpactBffContract = standard
    .zod(serviceSettingsImpactSchema, 'serviceSettingsImpact')
    .create()
    .summary('Predict a settings change before saving')
    .input((b) =>
        b.params((p) => p`/services/${p('id', z.uuid())}/settings/impact`).body(
            z.object({
                set: z.record(z.string(), z.unknown()).default({}),
                unset: z.array(z.string()).default([]),
                environmentKind: z.string().optional(),
            })
        )
    )
    .output(serviceSettingsImpactSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const servicesContract = oc.router({
    get: serviceGetContract,
    create: serviceCreateContract,
    update: serviceUpdateContract,
    remove: serviceRemoveContract,
    environments: serviceEnvironmentsContract,
    variables: serviceVariablesContract,
    createVariable: serviceVariableCreateContract,
    updateVariable: serviceVariableUpdateContract,
    removeVariable: serviceVariableRemoveContract,
    attachDomain: serviceAttachDomainContract,
    detachDomain: serviceDetachDomainContract,
    settings: serviceSettingsContract,
    patchSettings: serviceSettingsPatchContract,
    explainSetting: serviceSettingsExplainContract,
    settingsImpact: serviceSettingsImpactBffContract,
    schedules: serviceSchedulesContract,
})

export type ServicesContract = typeof servicesContract
