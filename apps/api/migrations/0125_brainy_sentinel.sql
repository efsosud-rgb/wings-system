ALTER TABLE "client_project_status_history" DROP CONSTRAINT "client_project_status_history_project_id_client_projects_id_fk";
--> statement-breakpoint
ALTER TABLE "client_project_status_history" ADD CONSTRAINT "client_project_status_history_project_id_client_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."client_projects"("id") ON DELETE restrict ON UPDATE no action;