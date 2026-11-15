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
    AuthDashboardProjectsProjectIdServicesServiceId,
    AuthDashboardProjectsProjectIdServicesServiceIdDeployments,
} from '@/routes'

import {
    buildCreateServiceInput,
    type CreateWizardPayload,
} from '../_utils/build-create-service-input'
import {
    deployNotStartedCopy,
    planFirstDeployment,
} from '../_utils/create-and-deploy'

export interface CreateServiceOptions {
    /** Start the first deployment right after the service is created. */
    deployAfterCreate: boolean
}

/** The fields of the create response the post-create steps read. */
interface CreatedService {
    id?: string
    name?: string
    providerId?: string
    providerConfig?: Record<string, unknown> | null
}

/**
 * Create a service from the wizard's output, then either attach the selected
 * domains and stop, or attach them and trigger the first deployment and go to
 * the service's deployments page so the operator watches the real run.
 *
 * Failure is reported per step: a failed deploy never pretends the service was
 * not created, and the toast links to the service that does exist.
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
    ): Promise<boolean> => {
        setCreating(true)
        try {
            const data = formData as CreateWizardPayload
            const created = (await createService.mutateAsync(
                buildCreateServiceInput(data, projectId)
            )) as CreatedService
            const serviceId = created.id

            const entries = data.network?.domainEntries ?? []
            if (serviceId && entries.length > 0) {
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
                    } catch (err) {
                        toast.error('Failed to attach one domain', {
                            description: isDefinedORPCError(err)
                                ? getErrorMessage(err, 'Unknown error')
                                : UNKNOWN_ORPC_ERROR_MESSAGE,
                        })
                    }
                }
                if (attached > 0) {
                    toast.success(
                        `Service created with ${String(attached)} domain${attached > 1 ? 's' : ''}`
                    )
                }
            }

            if (!options.deployAfterCreate) {
                toast.success('Service created successfully')
                return true
            }

            const openService = () => {
                if (serviceId) {
                    router.push(
                        AuthDashboardProjectsProjectIdServicesServiceId({
                            projectId,
                            serviceId,
                        })
                    )
                }
            }

            const request = planFirstDeployment({
                serviceId,
                providerId: created.providerId,
                providerConfig: created.providerConfig,
            })
            if (!request) {
                const copy = deployNotStartedCopy(created.name)
                toast.error(copy.title, { description: copy.description })
                return true
            }

            try {
                await triggerDeployment.mutateAsync(request)
            } catch (err) {
                const copy = deployNotStartedCopy(created.name)
                toast.error(copy.title, {
                    description: isDefinedORPCError(err)
                        ? `${copy.description} ${getErrorMessage(err, 'Unknown error')}`
                        : copy.description,
                    action: serviceId
                        ? { label: 'Open service', onClick: openService }
                        : undefined,
                })
                return true
            }

            toast.success('Deployment started', {
                description: 'The service is building now — the live run is below.',
            })
            router.push(
                AuthDashboardProjectsProjectIdServicesServiceIdDeployments({
                    projectId,
                    serviceId: request.serviceId,
                })
            )
            return true
        } catch (err) {
            toast.error('Failed to create service', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
            return false
        } finally {
            setCreating(false)
        }
    }

    return { submit, creating }
}
