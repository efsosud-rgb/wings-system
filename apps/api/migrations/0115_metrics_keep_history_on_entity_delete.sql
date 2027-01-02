ALTER TABLE "ad_metrics_breakdown_daily" DROP CONSTRAINT "ad_metrics_breakdown_daily_campaign_id_ad_campaigns_id_fk";
--> statement-breakpoint
ALTER TABLE "ad_metrics_daily" DROP CONSTRAINT "ad_metrics_daily_campaign_id_ad_campaigns_id_fk";
--> statement-breakpoint
ALTER TABLE "ad_metrics_daily" DROP CONSTRAINT "ad_metrics_daily_ad_set_id_ad_sets_id_fk";
--> statement-breakpoint
ALTER TABLE "ad_metrics_daily" DROP CONSTRAINT "ad_metrics_daily_ad_id_ad_ads_id_fk";
--> statement-breakpoint
ALTER TABLE "ad_metrics_breakdown_daily" ADD CONSTRAINT "ad_metrics_breakdown_daily_campaign_id_ad_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."ad_campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_metrics_daily" ADD CONSTRAINT "ad_metrics_daily_campaign_id_ad_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."ad_campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_metrics_daily" ADD CONSTRAINT "ad_metrics_daily_ad_set_id_ad_sets_id_fk" FOREIGN KEY ("ad_set_id") REFERENCES "public"."ad_sets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_metrics_daily" ADD CONSTRAINT "ad_metrics_daily_ad_id_ad_ads_id_fk" FOREIGN KEY ("ad_id") REFERENCES "public"."ad_ads"("id") ON DELETE set null ON UPDATE no action;