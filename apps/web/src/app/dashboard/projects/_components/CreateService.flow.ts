'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'

import { useTriggerDeployment } from '@/domains/deployment/hooks'
import { useAddServiceDomain } from '@/domains/domain/hooks'
import { useCreateService } from '@/domains/service/hooks'
import {
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
    isDefinedORPCError,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardDeployments,
    AuthDashboardProjectsProjectIdServicesServiceId,
} from '@/routes'

import {
    buildCreateServiceInput,
    type CreateWizardPayload,
} from '../_utils/build-create-service-input'
import {
    deployNotStartedCopy,
    planFirstDeployment,
    type FirstDeploymentRequest,
} from '../_utils/create-and-deploy'

export interface CreateServiceOptions {
    /** Start the first deployment right after the service is created. */
    deployAfterCreate: boolean
}

/**
 * What the create gesture actually produced. `serviceId` is always a real row;
 * `deploymentId` is the run the trigger returned, `null` when no run started.
 */
export interface CreateServiceResult {
    serviceId: string
    serviceName: string
    domainsAttached: number
    deploymentId: string | null
    environment: FirstDeploymentRequest['environment'] | null
}

function shortId(id: string): string {
    return id.slice(0, 8)
}

/**
 * Create a service from the wizard's output, then attach the selected domains
 * and, when asked, trigger the first deployment and open the run it returned.
 *
 * Returns `null` only when nothing was created — the wizard keeps the operator's
 * input in that case. A created service always yields a result, with
 * `deploymentId: null` when the first run did not start, because the service
 * exists and the operator must be told where it is.
 */
export function useCreateServiceFlow(projectId: string) {
    const router = useRouter()
    const createService = useCreateService()
    const addServiceDomain = useAddServiceDomain()
    const triggerDeployment = useTriggerDeployment()
    const [creating, setCreating] = useState(false)

    const submit = async (
        formData: unknown,
        options: CreateServiceOptions
    ): Promise<CreateServiceResult | null> => {
        setCreating(true)
        try {
            const data = formData as CreateWizardPayload
            // The create contract declares a status-keyed body, so unwrap it.
            const created = (
                await createService.mutateAsync(
                    buildCreateServiceInput(data, projectId)
                )
            ).body
            const serviceId = created.id
            const serviceName = created.name
            const openService = () => {
                router.push(
                    AuthDashboardProjectsProjectIdServicesServiceId({
                        projectId,
                        serviceId,
                    })
                )
            }

            const entries = data.network?.domainEntries ?? []
            let attached = 0
            for (const entry of entries) {
                try {
                    await addServiceDomain.mutateAsync({
                        params: { serviceId },
                        body: {
                            projectDomainId: entry.projectDomainId,
                            subdomain: entry.subdomain,
                            basePath: entry.basePath,
                            isPrimary: entry.isPrimary,
                            sslEnabled: entry.sslEnabled,
                            sslProvider: 'letsencrypt',
                        },
                    })
                    attached += 1
                } catch {
                    // Counted below; one gesture gets one message.
                }
            }
            const lostDomains = entries.length - attached
            const notes = [
                attached > 0
                    ? `${String(attached)} domain${attached === 1 ? '' : 's'} attached`
                    : null,
                lostDomains > 0
                    ? `${String(lostDomains)} of ${String(entries.length)} domains could not be attached`
                    : null,
            ].filter((note): note is string => note !== null)
            const withNotes = (base: string) =>
                notes.length > 0 ? `${base} — ${notes.join('; ')}` : base

            if (!options.deployAfterCreate) {
                toast.success('Service created', {
                    description: withNotes(
                        `“${serviceName}” is ready. Opening it now.`
                    ),
                })
                openService()
                return {
                    serviceId,
                    serviceName,
                    domainsAttached: attached,
                    deploymentId: null,
                    environment: null,
                }
            }

            const request = planFirstDeployment({
                serviceId,
                providerId: created.providerId,
                providerConfig: created.providerConfig,
            })
            if (!request) {
                const copy = deployNotStartedCopy(serviceName)
                toast.error(copy.title, {
                    description: withNotes(copy.description),
                    action: { label: 'Open service', onClick: openService },
                })
                openService()
                return {
                    serviceId,
                    serviceName,
                    domainsAttached: attached,
                    deploymentId: null,
                    environment: null,
                }
            }

            try {
                const run = await triggerDeployment.mutateAsync(request)
                toast.success(`Deployment queued for ${request.environment}`, {
                    description: withNotes(
                        `“${serviceName}” is building. Opening run ${shortId(run.deploymentId)}.`
                    ),
                })
                router.push(
                    AuthDashboardDeployments(undefined, {
                        project: projectId,
                        service: serviceId,
                        deploymentId: run.deploymentId,
                        environment: request.environment,
                    })
                )
                return {
                    serviceId,
                    serviceName,
                    domainsAttached: attached,
                    deploymentId: run.deploymentId,
                    environment: request.environment,
                }
            } catch (err) {
                const copy = deployNotStartedCopy(serviceName)
                toast.error(copy.title, {
                    description: isDefinedORPCError(err)
                        ? withNotes(
                              `${copy.description} ${getErrorMessage(err, 'Unknown error')}`
                          )
                        : withNotes(copy.description),
                    action: { label: 'Open service', onClick: openService },
                })
                openService()
                return {
                    serviceId,
                    serviceName,
                    domainsAttached: attached,
                    deploymentId: null,
                    environment: null,
                }
            }
        } catch (err) {
            toast.error('Failed to create service', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
            return null
        } finally {
            setCreating(false)
        }
    }

    return { submit, creating }
}
