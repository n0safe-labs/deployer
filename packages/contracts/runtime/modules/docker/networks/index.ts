import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { dockerListNetworksContract } from './list'
import {
    dockerConnectNetworkContract,
    dockerCreateNetworkContract,
    dockerDisconnectNetworkContract,
    dockerRemoveNetworkContract,
} from './mutations'

export const dockerNetworksContract = oc
    .meta(openapi({ tags: ['Docker Networks'], prefix: '/networks' }))
    .router({
        list: dockerListNetworksContract,
        create: dockerCreateNetworkContract,
        remove: dockerRemoveNetworkContract,
        connect: dockerConnectNetworkContract,
        disconnect: dockerDisconnectNetworkContract,
    })

export { dockerListNetworksContract }
export { dockerNetworkListConfigSchemas } from './list'
export type { DockerNetworkListInput } from './list'
export {
    dockerConnectNetworkContract,
    dockerCreateNetworkContract,
    dockerDisconnectNetworkContract,
    dockerRemoveNetworkContract,
}
export {
    dockerNetworkConnectBodySchema,
    dockerNetworkCreatedSchema,
    dockerNetworkCreateBodySchema,
    dockerNetworkDisconnectBodySchema,
    dockerNetworkDriverSchema,
    dockerNetworkMutationAckSchema,
    dockerNetworkRemoveBodySchema,
} from './mutations'
export type {
    DockerNetworkConnectBodyInput,
    DockerNetworkCreated,
    DockerNetworkCreateBodyInput,
    DockerNetworkDisconnectBodyInput,
    DockerNetworkDriver,
    DockerNetworkMutationAck,
    DockerNetworkRemoveBodyInput,
} from './mutations'
