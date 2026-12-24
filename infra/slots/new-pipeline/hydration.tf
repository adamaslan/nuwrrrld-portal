locals {
  hydration_job_name = "nwf-hydration"
  # Created only once a tested image digest and every verified secret version
  # are configured. The explicit versions prevent a
  # disabled `latest` version from breaking scheduled job startup.
  hydration_enabled = (
    var.hydration_image_digest != "" &&
    var.hydration_secrets_ready &&
    alltrue([for version in values(var.hydration_secret_versions) : version != ""])
  ) ? 1 : 0
  hydration_secret_env = {
    HYDRATION_PUSH_SECRET  = "hydration_push_secret"
    ALPACA_API_KEY         = "alpaca_api_key"
    ALPACA_API_SECRET      = "alpaca_api_secret"
    SOURCE_DATABASE_URL    = "source_database_url"
    COCKROACH_DATABASE_URL = "cockroach_database_url"
  }
}

resource "google_project_service" "run" {
  project            = var.slot_project_id
  service            = "run.googleapis.com"
  disable_on_destroy = false
  depends_on         = [terraform_data.project_guard]
}

resource "google_project_service" "cloudscheduler" {
  project            = var.slot_project_id
  service            = "cloudscheduler.googleapis.com"
  disable_on_destroy = false
  depends_on         = [terraform_data.project_guard]
}

# Identity that only Cloud Scheduler uses to start the job. It has no
# secret access and no repository access.
resource "google_service_account" "hydration_scheduler" {
  project      = var.slot_project_id
  account_id   = "nwf-hydration-scheduler"
  display_name = "NWF hydration scheduler"
  depends_on   = [google_project_service.sts]

  lifecycle {
    prevent_destroy = true
  }
}

# Hydrates production through the portal, runs the shadow engine, then copies the
# result to CockroachDB (deploy/hydration-job/run.mjs). It replaces the GitHub
# crons in hydrate-universe.yml; see infra/README.md for the cutover.
resource "google_cloud_run_v2_job" "hydration" {
  count = local.hydration_enabled

  project  = var.slot_project_id
  location = var.region
  name     = local.hydration_job_name
  labels   = { app = "nwf", slot = "hydration" }

  template {
    task_count = 1

    template {
      service_account = google_service_account.runtime["hydration"].email
      max_retries     = 1
      timeout         = "1800s"

      containers {
        image = "${google_artifact_registry_repository.images["hydration"].registry_uri}/${var.hydration_image_name}@${var.hydration_image_digest}"

        resources {
          limits = {
            cpu    = "1"
            memory = "512Mi"
          }
        }

        env {
          name  = "PORTAL_URL"
          value = var.hydration_portal_url
        }

        # Anything but "true" makes the job a dry run.
        env {
          name  = "ENABLE_HYDRATION_WRITES"
          value = tostring(var.hydration_live)
        }

        dynamic "env" {
          for_each = local.hydration_secret_env
          content {
            name = env.key
            value_source {
              secret_key_ref {
                secret  = google_secret_manager_secret.slot["hydration/${env.value}"].secret_id
                version = var.hydration_secret_versions[env.value]
              }
            }
          }
        }
      }
    }
  }

  depends_on = [google_project_service.run, google_secret_manager_secret_iam_member.runtime_access]
}

resource "google_cloud_run_v2_job_iam_member" "scheduler_invoker" {
  count = local.hydration_enabled

  project  = var.slot_project_id
  location = var.region
  name     = google_cloud_run_v2_job.hydration[0].name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.hydration_scheduler.email}"
}

# Three weekday runs in Eastern time (America/New_York follows DST): 9:50 and
# 12:20 (intraday partial bars, is_final=false), and 16:20 (full chain: cards,
# bars, engine). Every run ends with the CockroachDB copy. Holidays skip before
# any fetch (run.mjs slotFor).
# Paused until both manual writes and automatic scheduling are enabled.
resource "google_cloud_scheduler_job" "hydration" {
  for_each = local.hydration_enabled == 1 ? toset(["morning", "midday", "close"]) : toset([])

  project   = var.slot_project_id
  region    = var.region
  name      = "nwf-hydration-${each.key}"
  time_zone = "America/New_York"
  schedule  = var.hydration_schedules[each.key]
  paused    = !(var.hydration_live && var.hydration_schedules_active)

  http_target {
    http_method = "POST"
    uri         = "https://run.googleapis.com/v2/projects/${var.slot_project_id}/locations/${var.region}/jobs/${local.hydration_job_name}:run"

    oauth_token {
      service_account_email = google_service_account.hydration_scheduler.email
    }
  }

  retry_config {
    retry_count = 0
  }

  depends_on = [google_project_service.cloudscheduler, google_cloud_run_v2_job_iam_member.scheduler_invoker]
}
