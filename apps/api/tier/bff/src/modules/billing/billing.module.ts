import { createModuleContext } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { BillingClientsPort } from './billing.clients.port'
import { BillingAccountController } from './controllers/billing-account.controller'
import { BillingWebhookController } from './controllers/billing-webhook.controller'
import { CostAllocationController } from './controllers/cost-allocation.controller'
import { InvoiceController } from './controllers/invoice.controller'
import { StripeProvider } from './providers/stripe.provider'
import { BillingAccountRepository } from './repositories/billing-account.repository'
import { CostAllocationRepository } from './repositories/cost-allocation.repository'
import { InvoiceRepository } from './repositories/invoice.repository'
import { BillingAccountService } from './services/billing-account/billing-account.service'
import { BillingWebhookService } from './services/billing-webhook/billing-webhook.service'
import { CostAllocationService } from './services/cost-allocation/cost-allocation.service'
import { InvoiceService } from './services/invoice/invoice.service'

/**
 * Billing — the tenant's FinOps and monetization surface (`B08`).
 *
 * ── WHY THE BFF OWNS THESE TABLES ───────────────────────────────────────────
 * Price sheets, cost centres, budgets, invoices and the account are edge
 * commercial state: no domain service owns what a period was billed at or what
 * a reviewer decided to charge. The runtime still owns the measurements and the
 * project service still owns projects; this module reads both through the typed
 * clients and composes the money the screen shows.
 *
 * ── WHY THE CLIENT PORT IS DECLARED IN NEST AND IN THE CONTEXT ─────────────
 * `ServiceClientRegistry` is provided globally by `ServiceClientModule`; the
 * tag still has to appear in this module's Effect context so the controllers'
 * `.effect()` handlers and the services can `yield*` it. `DatabasePort` is
 * `@Global()`'s database module, so it is only declared here, never imported.
 */
export class BillingModule extends createModuleContext(
    {
        controllers: [
            CostAllocationController,
            BillingAccountController,
            InvoiceController,
            BillingWebhookController,
        ],
        providers: [
            {
                provide: BillingClientsPort,
                useExisting: ServiceClientRegistry,
            },
            {
                provide: CostAllocationRepository,
                useClass: CostAllocationRepository.live,
            },
            {
                provide: BillingAccountRepository,
                useClass: BillingAccountRepository.live,
            },
            {
                provide: InvoiceRepository,
                useClass: InvoiceRepository.live,
            },
            {
                provide: StripeProvider,
                useClass: StripeProvider.live,
            },
            {
                provide: CostAllocationService,
                useClass: CostAllocationService.live,
            },
            {
                provide: BillingAccountService,
                useClass: BillingAccountService.live,
            },
            {
                provide: InvoiceService,
                useClass: InvoiceService.live,
            },
            {
                provide: BillingWebhookService,
                useClass: BillingWebhookService.live,
            },
        ],
    },
    DatabasePort,
    BillingClientsPort,
    CostAllocationRepository,
    BillingAccountRepository,
    InvoiceRepository,
    StripeProvider,
    CostAllocationService,
    BillingAccountService,
    InvoiceService,
    BillingWebhookService
) {}
