import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

import {
    DRIFT_CONFLICT_CODE,
    DRIFT_CONFLICT_STATUS,
    DRIFT_REFUSED_CODE,
    DRIFT_REFUSED_STATUS,
    driftActionSchema,
    driftConflictPayloadSchema,
    driftPolicySchema,
    driftRefusedPayloadSchema,
    driftReportDetailSchema,
    driftReportSchema,
    getDriftPolicyQuerySchema,
    getDriftReportQuerySchema,
    listDriftActionsQuerySchema,
    listDriftPoliciesQuerySchema,
    listDriftReportsQuerySchema,
    pauseDriftPolicyInputSchema,
    resumeDriftPolicyInputSchema,
    scanDriftInputSchema,
    setDriftPolicyInputSchema,
} from './schemas'

export * from './schemas'

export function driftRefusedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(DRIFT_REFUSED_CODE)
        .message('Drift reconciliation refused to run without its dependency')
        .status(DRIFT_REFUSED_STATUS)
        .data(driftRefusedPayloadSchema)
}

export function driftConflictError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(DRIFT_CONFLICT_CODE)
        .message(
            'The drift reconciliation request conflicts with persisted state'
        )
        .status(DRIFT_CONFLICT_STATUS)
        .data(driftConflictPayloadSchema)
}

const driftErrors = (e: (code?: string) => ErrorDefinitionBuilder) => [
    ...standardDomainErrorContracts(e),
    driftRefusedError(e),
    driftConflictError(e),
]

const policyOps = standard.zod(driftPolicySchema, 'driftPolicy')
const policyListOps = standard.zod(driftPolicySchema.array(), 'driftPolicyList')
const reportOps = standard.zod(driftReportSchema, 'driftReport')
const reportDetailOps = standard.zod(
    driftReportDetailSchema,
    'driftReportDetail'
)
const reportListOps = standard.zod(driftReportSchema.array(), 'driftReportList')
const actionListOps = standard.zod(driftActionSchema.array(), 'driftActionList')

export const driftPolicyGetContract = policyOps
    .list()
    .path('/policies/get')
    .input((b) => b.query(getDriftPolicyQuerySchema))
    .output(driftPolicySchema)
    .errors(driftErrors)
    .build()

export const driftPolicyListContract = policyListOps
    .list()
    .path('/policies')
    .input((b) => b.query(listDriftPoliciesQuerySchema))
    .output(driftPolicySchema.array())
    .errors(driftErrors)
    .build()

export const driftPolicySetContract = policyOps
    .create()
    .path('/policies')
    .input((b) => b.body(setDriftPolicyInputSchema))
    .output(driftPolicySchema)
    .errors(driftErrors)
    .build()

export const driftPolicyPauseContract = policyOps
    .create()
    .path('/policies/pause')
    .input((b) => b.body(pauseDriftPolicyInputSchema))
    .output(driftPolicySchema)
    .errors(driftErrors)
    .build()

export const driftPolicyResumeContract = policyOps
    .create()
    .path('/policies/resume')
    .input((b) => b.body(resumeDriftPolicyInputSchema))
    .output(driftPolicySchema)
    .errors(driftErrors)
    .build()

export const driftScanContract = reportDetailOps
    .create()
    .path('/scans')
    .input((b) => b.body(scanDriftInputSchema))
    .output(driftReportDetailSchema)
    .errors(driftErrors)
    .build()

export const driftReportListContract = reportListOps
    .list()
    .path('/reports')
    .input((b) => b.query(listDriftReportsQuerySchema))
    .output(driftReportSchema.array())
    .errors(driftErrors)
    .build()

export const driftReportGetContract = reportDetailOps
    .list()
    .path('/reports/get')
    .input((b) => b.query(getDriftReportQuerySchema))
    .output(driftReportDetailSchema)
    .errors(driftErrors)
    .build()

export const driftActionListContract = actionListOps
    .list()
    .path('/actions')
    .input((b) => b.query(listDriftActionsQuerySchema))
    .output(driftActionSchema.array())
    .errors(driftErrors)
    .build()

export const driftReconciliationContract = oc
    .meta(
        openapi({
            tags: ['Drift reconciliation'],
            prefix: '/drift-reconciliation',
        })
    )
    .router({
        getPolicy: driftPolicyGetContract,
        listPolicies: driftPolicyListContract,
        setPolicy: driftPolicySetContract,
        pausePolicy: driftPolicyPauseContract,
        resumePolicy: driftPolicyResumeContract,
        scan: driftScanContract,
        listReports: driftReportListContract,
        getReport: driftReportGetContract,
        listActions: driftActionListContract,
    })

export type DriftReconciliationContract = typeof driftReconciliationContract
