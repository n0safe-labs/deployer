/**
 * The setup app's registration of the node-state repositories.
 *
 * The package's `NodeStateLayer` builds all three over `LocalDatabase`; this module supplies the
 * database and registers the definition, instead of constructing the repositories in factories.
 */
import { createGlobalModule } from '@deployer/nest-effect'
import { NodeStateLayer } from '@deployer/node-state'

import { LocalDatabaseModule } from '@/config/database/local-database.module'

export const NodeStateModule = createGlobalModule({
    imports: [LocalDatabaseModule],
    providers: [NodeStateLayer],
    exports: [NodeStateLayer],
})
