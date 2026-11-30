terraform {
  required_version = ">= 1.5"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
}
provider "google" {
  project = var.project_id
  region  = var.region
}
resource "google_project_service" "apis" {
  for_each           = toset(["run.googleapis.com", "cloudscheduler.googleapis.com", "monitoring.googleapis.com", "storage.googleapis.com", "iamcredentials.googleapis.com"])
  service            = each.value
  disable_on_destroy = false
}
resource "google_storage_bucket" "results" {
  name                        = var.result_bucket_name
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false
  versioning { enabled = true }
  retention_policy { retention_period = 604800 }
  lifecycle { prevent_destroy = true }
}
resource "google_service_account" "runner" { account_id = "new-pipeline-runner" }
resource "google_service_account" "watchdog" { account_id = "new-pipeline-watchdog" }
resource "google_service_account" "scheduler" { account_id = "new-pipeline-scheduler" }
resource "google_service_account_iam_member" "federation" {
  service_account_id = google_service_account.runner.name
  role               = "roles/iam.workloadIdentityUser"
  member             = var.github_wif_principal
}
resource "google_storage_bucket_iam_member" "writer" {
  bucket = google_storage_bucket.results.name
  role   = "roles/storage.objectCreator"
  member = "serviceAccount:${google_service_account.runner.email}"
  condition {
    title      = "new_pipeline_append_only"
    expression = "resource.name.startsWith('projects/_/buckets/${google_storage_bucket.results.name}/objects/outcomes/new-pipeline/') || resource.name.startsWith('projects/_/buckets/${google_storage_bucket.results.name}/objects/budget/new-pipeline/')"
  }
}
resource "google_storage_bucket_iam_member" "reader" {
  bucket = google_storage_bucket.results.name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.watchdog.email}"

}
resource "google_project_iam_member" "metrics" {
  project = var.project_id
  role    = "roles/monitoring.metricWriter"
  member  = "serviceAccount:${google_service_account.watchdog.email}"
}
resource "google_monitoring_metric_descriptor" "health" {
  type         = "custom.googleapis.com/new_pipeline/watchdog_health"
  metric_kind  = "GAUGE"
  value_type   = "INT64"
  display_name = "New pipeline watchdog health"
}
resource "google_cloud_run_v2_service" "watchdog" {
  name                = "new-pipeline-watchdog"
  location            = var.region
  deletion_protection = true
  depends_on          = [google_project_service.apis]
  template {
    service_account = google_service_account.watchdog.email
    timeout         = "120s"
    scaling { max_instance_count = 1 }
    containers {
      image = var.watchdog_image
      env {
        name  = "RESULT_BUCKET"
        value = google_storage_bucket.results.name
      }
      env {
        name  = "PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "DEADLINE_HOUR_UTC"
        value = tostring(var.deadline_hour_utc)
      }
    }
  }
}
resource "google_cloud_run_v2_service_iam_member" "invoker" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.watchdog.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.scheduler.email}"
}
resource "google_cloud_scheduler_job" "watchdog" {
  name             = "new-pipeline-watchdog"
  region           = var.region
  schedule         = "*/5 * * * *"
  time_zone        = "Etc/UTC"
  attempt_deadline = "180s"
  http_target {
    uri         = google_cloud_run_v2_service.watchdog.uri
    http_method = "POST"
    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = google_cloud_run_v2_service.watchdog.uri
    }
  }
  depends_on = [google_cloud_run_v2_service_iam_member.invoker]
}
resource "google_monitoring_notification_channel" "email" {
  display_name = "New pipeline operator"
  type         = "email"
  labels       = { email_address = var.alert_email }
}
resource "google_monitoring_alert_policy" "failure" {
  display_name = "New pipeline missing, failed, or warning outcome"
  combiner     = "OR"
  alert_strategy {
    notification_prompts = ["OPENED", "CLOSED"]
  }
  notification_channels = [google_monitoring_notification_channel.email.name]
  conditions {
    display_name = "Watchdog reports unhealthy"
    condition_threshold {
      filter          = "metric.type=\"${google_monitoring_metric_descriptor.health.type}\" AND resource.type=\"global\""
      comparison      = "COMPARISON_LT"
      threshold_value = 1
      duration        = "0s"
    }
  }
  conditions {
    display_name = "Watchdog heartbeat absent for 15 minutes"
    condition_absent {
      filter   = "metric.type=\"${google_monitoring_metric_descriptor.health.type}\" AND resource.type=\"global\""
      duration = "900s"
    }
  }
}
output "result_bucket" { value = google_storage_bucket.results.name }
output "runner_service_account" { value = google_service_account.runner.email }
