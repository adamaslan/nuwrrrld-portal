# Service Usage and Cloud Resource Manager are enabled by the step 1.1
# preflight, because Terraform needs them before it can enable anything else.
resource "google_project_service" "apis" {
  for_each = toset([
    "storage.googleapis.com",
    "bigquery.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "sts.googleapis.com",
    "billingbudgets.googleapis.com",
  ])
  service            = each.key
  disable_on_destroy = false
}

# ── The lake bucket ─────────────────────────────────────────────────────────
resource "google_storage_bucket" "lake" {
  name                        = var.bucket_name
  location                    = upper(var.region)
  storage_class               = "STANDARD" # free tier covers STANDARD only
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  # Deleted objects would otherwise be billed for 7 days of soft-delete.
  soft_delete_policy {
    retention_duration_seconds = 0
  }

  # Scratch space only. bronze/silver/gold are never expired.
  lifecycle_rule {
    condition {
      age            = 3
      matches_prefix = ["tmp/"]
    }
    action {
      type = "Delete"
    }
  }

  labels     = { app = "nuwrrrld", purpose = "data-lake" }
  depends_on = [google_project_service.apis]

  lifecycle {
    prevent_destroy = true # the lake is the archive; destroying it is T6 data deletion
  }
}

# ── BigQuery dataset, same region as the bucket ────────────────────────────
resource "google_bigquery_dataset" "lake" {
  dataset_id                 = "nwf_lake"
  location                   = var.region
  description                = "External tables over the GCS lake (gold), plus native user_ideas."
  delete_contents_on_destroy = false
  labels                     = { app = "nuwrrrld" }
  depends_on                 = [google_project_service.apis]
}

# ── Service accounts: one writer, one reader ───────────────────────────────
resource "google_service_account" "writer" {
  account_id   = "nwf-lake-writer"
  display_name = "NuWrrrld lake writer (GitHub Actions exports)"
  depends_on   = [google_project_service.apis]
}

resource "google_service_account" "reader" {
  account_id   = "nwf-lake-reader"
  display_name = "NuWrrrld lake reader (backtests)"
  depends_on   = [google_project_service.apis]
}

# Writer may create objects but not read, list, delete or overwrite them:
# the lake is append-only by permission. Smoke tests therefore WRITE, never list.
resource "google_storage_bucket_iam_member" "writer_create" {
  bucket = google_storage_bucket.lake.name
  role   = "roles/storage.objectCreator"
  member = "serviceAccount:${google_service_account.writer.email}"
}

resource "google_storage_bucket_iam_member" "reader_view" {
  bucket = google_storage_bucket.lake.name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.reader.email}"
}

resource "google_bigquery_dataset_iam_member" "reader_data" {
  dataset_id = google_bigquery_dataset.lake.dataset_id
  role       = "roles/bigquery.dataViewer"
  member     = "serviceAccount:${google_service_account.reader.email}"
}

resource "google_project_iam_member" "reader_jobs" {
  project = var.project_id
  role    = "roles/bigquery.jobUser"
  member  = "serviceAccount:${google_service_account.reader.email}"
}

# ── Keyless GitHub Actions auth (Workload Identity Federation) ─────────────
# Same trust pattern as infra/slots/new-pipeline: numeric owner and repo IDs,
# one branch. A renamed or transferred repo cannot inherit the trust.
resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = var.wif_pool_id
  display_name              = "NWF lake GitHub Actions"
  depends_on                = [google_project_service.apis]

  lifecycle {
    prevent_destroy = true # a deleted pool ID stays reserved for 30 days
  }
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-oidc"
  display_name                       = "GitHub OIDC (main only)"

  # Only this repo's main branch may authenticate; pull requests and forks cannot.
  attribute_condition = "assertion.repository_owner_id == '${var.github_owner_id}' && assertion.repository_id == '${var.github_repository_id}' && assertion.ref == 'refs/heads/main'"

  attribute_mapping = {
    "google.subject"          = "assertion.sub"
    "attribute.repository_id" = "assertion.repository_id"
    "attribute.ref"           = "assertion.ref"
  }

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "github_as_writer" {
  service_account_id = google_service_account.writer.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository_id/${var.github_repository_id}"
  depends_on         = [google_iam_workload_identity_pool_provider.github]
}
