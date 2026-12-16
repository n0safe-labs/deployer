/** Feature and scope vocabulary owned by G05 peer workload auth. */
export const PEER_FEATURE = 'auth' as const
export const PEER_ASSERT_SCOPE = 'auth.peer' as const
export const PEER_VERIFY_SCOPE = 'auth.verify' as const
export const PEER_FEATURE_SCOPES = {
    [PEER_FEATURE]: [PEER_ASSERT_SCOPE, PEER_VERIFY_SCOPE],
} as const

/** Registry additions G05 contributes to the shared runtime protocol. */
export const PEER_PROCEDURE_REGISTRY_ADDITIONS = [
    {
        id: 'auth.peerAssertion',
        method: 'POST',
        path: '/v1/auth/peer-assertion',
        action: 'auth.peerAssertion',
        feature: PEER_FEATURE,
        scope: PEER_ASSERT_SCOPE,
        servedBy: 'agent',
        mutation: true,
    },
    {
        id: 'auth.peerVerify',
        method: 'POST',
        path: '/v1/auth/peer/verify',
        action: 'auth.peerVerify',
        feature: PEER_FEATURE,
        scope: PEER_VERIFY_SCOPE,
        servedBy: 'agent',
        mutation: true,
    },
] as const
