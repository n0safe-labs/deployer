import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { dockerImageSecurityScanHistoryContract } from '../../../security/scanning/images/history'
import { dockerImageSecurityScanStreamContract } from '../../../security/scanning/images/stream'

export const dockerImageSecurityScanningContract = oc
    .meta(
        openapi({
            tags: ['Docker Image Security Scanning'],
            prefix: '/scanning',
        })
    )
    .router({
        stream: dockerImageSecurityScanStreamContract,
        history: dockerImageSecurityScanHistoryContract,
    })

export {
    dockerImageSecurityScanStreamContract,
    dockerImageSecurityScanHistoryContract,
}
