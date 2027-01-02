ALTER TABLE "lead_contacts" ADD COLUMN "tenant_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_sequence_steps" ADD COLUMN "tenant_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_stage_limits" ADD COLUMN "tenant_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_meeting_analysis_runs" ADD COLUMN "tenant_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "crm_meetings" ADD COLUMN "tenant_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "wa_conversation_reads" ADD COLUMN "tenant_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
ALTER TABLE "sofia_ai_runs" ADD COLUMN "tenant_id" uuid DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL;--> statement-breakpoint
-- The rows that already exist belong to the tenant of their parent, not to the
-- column default: fill them from there before the foreign key goes in.
UPDATE "lead_contacts" t SET "tenant_id" = p."tenant_id" FROM "leads" p WHERE p."id" = t."lead_id" AND t."tenant_id" <> p."tenant_id";--> statement-breakpoint
UPDATE "crm_meetings" t SET "tenant_id" = p."tenant_id" FROM "leads" p WHERE p."id" = t."lead_id" AND t."tenant_id" <> p."tenant_id";--> statement-breakpoint
UPDATE "crm_meeting_analysis_runs" t SET "tenant_id" = p."tenant_id" FROM "crm_meetings" p WHERE p."id" = t."meeting_id" AND t."tenant_id" <> p."tenant_id";--> statement-breakpoint
UPDATE "crm_sequence_steps" t SET "tenant_id" = p."tenant_id" FROM "crm_sequences" p WHERE p."id" = t."sequence_id" AND t."tenant_id" <> p."tenant_id";--> statement-breakpoint
UPDATE "crm_stage_limits" t SET "tenant_id" = p."tenant_id" FROM "crm_stages" p WHERE p."id" = t."stage_id" AND t."tenant_id" <> p."tenant_id";--> statement-breakpoint
UPDATE "wa_conversation_reads" t SET "tenant_id" = p."tenant_id" FROM "wa_conversations" p WHERE p."id" = t."conversation_id" AND t."tenant_id" <> p."tenant_id";--> statement-breakpoint
UPDATE "sofia_ai_runs" t SET "tenant_id" = p."tenant_id" FROM "wa_conversations" p WHERE p."id" = t."conversation_id" AND t."tenant_id" <> p."tenant_id";--> statement-breakpoint
ALTER TABLE "lead_contacts" ADD CONSTRAINT "lead_contacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_sequence_steps" ADD CONSTRAINT "crm_sequence_steps_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_stage_limits" ADD CONSTRAINT "crm_stage_limits_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_meeting_analysis_runs" ADD CONSTRAINT "crm_meeting_analysis_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crm_meetings" ADD CONSTRAINT "crm_meetings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wa_conversation_reads" ADD CONSTRAINT "wa_conversation_reads_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sofia_ai_runs" ADD CONSTRAINT "sofia_ai_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;