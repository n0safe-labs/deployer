import { createModuleContext } from '@deployer/nest-effect'
import { RoleCatalogueModule } from '@deployer/shared/core/authz/role-catalogue.module'

import { AuthzCatalogueController } from './controllers/authz-catalogue.controller'

/**
 * The catalogue snapshot identity serves to its peers.
 *
 * It imports `RoleCatalogueModule` because the controller yields `PermissionStoreService`, the read identity decides from;
 * the module is a single static class, so this reuses the instance the rest of the app already has.
 */
export class AuthzCatalogueDomainModule extends createModuleContext({
    imports: [RoleCatalogueModule],
    controllers: [AuthzCatalogueController],
}) {}
