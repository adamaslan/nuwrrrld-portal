# The backup on its own: same image, `--backup-only`. It runs even when the
# hydration job never started, hung or crashed, and holds only the two database
# URLs: no push credential and no feed key. It needs only the image and those two
# secret versions, so a missing hydration credential does not remove it.
locals {
  backup_enabled = (
    var.hydration_image_digest != "" &&
    var.hydration_secret_versions.source_database_url != "" &&
    var.hydration_secret_versions.cockroach_database_url != ""
  ) ? 1 : 0
}

resource "google_service_account" "backup" {
  project      = var.slot_project_id
  account_id   = "nwf-backup-runtime"
  display_name = "NWF backup runtime"
  depends_on   = [google_project_service.sts]

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_secret_manager_secret_iam_member" "backup_access" {
  for_each = toset(["source_database_url", "cockroach_database_url"])

  project   = var.slot_project_id
  secret_id = google_secret_manager_secret.slot["hydration/${each.key}"].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.backup.email}"
}

resource "google_cloud_run_v2_job" "backup" {
  count = local.backup_enabled

  project  = var.slot_project_id
  location = var.region
  name     = "nwf-backup"
  labels   = { app = "nwf", slot = "hydration" }

  template {
    task_count = 1

    template {
      service_account = google_service_account.backup.email
      max_retries     = 1
      timeout         = "1800s"

      containers {
        image = "${google_artifact_registry_repository.images["hydration"].registry_uri}/${var.hydration_image_name}@${var.hydration_image_digest}"
        args  = ["--backup-only"]

        resources {
          limits = {
            cpu    = "1"
            memory = "512Mi"
          }
        }

        env {
          name  = "ENABLE_BACKUP_WRITES"
          value = tostring(var.backup_live)
        }

        dynamic "env" {
          for_each = {
            SOURCE_DATABASE_URL    = "source_database_url"
            COCKROACH_DATABASE_URL = "cockroach_database_url"
          }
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

  depends_on = [google_project_service.run, google_secret_manager_secret_iam_member.backup_access]
}

resource "google_cloud_run_v2_job_iam_member" "backup_invoker" {
  count = local.backup_enabled

  project  = var.slot_project_id
  location = var.region
  name     = google_cloud_run_v2_job.backup[0].name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.hydration_scheduler.email}"
}

resource "google_cloud_scheduler_job" "backup" {
  count = local.backup_enabled

  project   = var.slot_project_id
  region    = var.region
  name      = "nwf-backup-nightly"
  time_zone = "America/New_York"
  schedule  = var.backup_schedule
  paused    = !var.backup_live

  http_target {
    http_method = "POST"
    uri         = "https://run.googleapis.com/v2/projects/${var.slot_project_id}/locations/${var.region}/jobs/${google_cloud_run_v2_job.backup[0].name}:run"

    oauth_token {
      service_account_email = google_service_account.hydration_scheduler.email
    }
  }

  retry_config {
    retry_count = 0
  }

  depends_on = [google_project_service.cloudscheduler, google_cloud_run_v2_job_iam_member.backup_invoker]
}
