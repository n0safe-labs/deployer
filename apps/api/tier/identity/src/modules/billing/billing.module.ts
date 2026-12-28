import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { BillingAccountInternalController } from './controllers/billing-account-internal.controller'
import { CostAllocationInternalController } from './controllers/cost-allocation-internal.controller'
import { BillingInvoiceInternalController } from './controllers/billing-invoice-internal.controller'
import { BillingAccountRepository } from './repositories/billing-account.repository'
import { CostAllocationRepository } from './repositories/cost-allocation.repository'
import { InvoiceRepository } from './repositories/invoice.repository'

/** Identity owns billing invoices, lines, events and dunning attempts. */
export class BillingDomainModule extends createModuleContext(
    {
        controllers: [
            BillingInvoiceInternalController,
            BillingAccountInternalController,
            CostAllocationInternalController,
        ],
        providers: [
            {
                provide: InvoiceRepository,
                useClass: InvoiceRepository.live,
            },
            {
                provide: BillingAccountRepository,
                useClass: BillingAccountRepository.live,
            },
            {
                provide: CostAllocationRepository,
                useClass: CostAllocationRepository.live,
            },
        ],
    },
    DatabasePort
) {}
