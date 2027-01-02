ALTER TABLE "ad_ads" DROP CONSTRAINT "ad_ads_ad_set_id_ad_sets_id_fk";
--> statement-breakpoint
ALTER TABLE "ad_ads" DROP CONSTRAINT "ad_ads_campaign_id_ad_campaigns_id_fk";
--> statement-breakpoint
ALTER TABLE "ad_sets" DROP CONSTRAINT "ad_sets_campaign_id_ad_campaigns_id_fk";
--> statement-breakpoint
ALTER TABLE "ad_ads" ADD CONSTRAINT "ad_ads_ad_set_id_ad_sets_id_fk" FOREIGN KEY ("ad_set_id") REFERENCES "public"."ad_sets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_ads" ADD CONSTRAINT "ad_ads_campaign_id_ad_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."ad_campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_sets" ADD CONSTRAINT "ad_sets_campaign_id_ad_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."ad_campaigns"("id") ON DELETE restrict ON UPDATE no action;