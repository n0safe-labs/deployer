-- NET-032: the TLS certificate inventory. One row per probed domain, fed by a
-- real handshake; `missing` is an honest state (no certificate presented).
CREATE TABLE "domain_certificates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_domain_id" uuid NOT NULL,
	"host" varchar(255) NOT NULL,
	"status" text DEFAULT 'missing' NOT NULL,
	"issuer" text,
	"subject" text,
	"not_before" timestamp,
	"not_after" timestamp,
	"last_error" text,
	"last_checked_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "domain_certificates" ADD CONSTRAINT "domain_certificates_project_domain_id_project_domains_id_fk" FOREIGN KEY ("project_domain_id") REFERENCES "public"."project_domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "domain_certificates_domain_host_unique" ON "domain_certificates" USING btree ("project_domain_id","host");--> statement-breakpoint
CREATE INDEX "domain_certificates_not_after_idx" ON "domain_certificates" USING btree ("not_after");--> statement-breakpoint
CREATE INDEX "domain_certificates_status_idx" ON "domain_certificates" USING btree ("status");
