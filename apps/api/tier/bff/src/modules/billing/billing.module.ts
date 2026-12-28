import { createModuleContext } from '@deployer/nest-effect'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClientRegistry, ServiceClients } from '@deployer/shared/server'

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
 * ── WHY IDENTITY OWNS THESE TABLES ──────────────────────────────────────────
 * Price sheets, cost centres, budgets, invoices and the account are commercial
 * state owned by identity and reached through its peer-only internal contract.
 * The runtime still owns the measurements and the project service still owns
 * projects; this module reads both through the typed clients and composes the
 * money the screen shows.
 *
 * ── WHY THE CLIENT PORT IS DECLARED IN NEST AND IN THE CONTEXT ─────────────
 * `ServiceClientRegistry` is provided globally by `ServiceClientModule`; the
 * tag still has to appear in this module's Effect context so the controllers'
 * `.effect()` handlers and the services can `yield*` it.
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
    ServiceClients,
    PlatformSecret,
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
