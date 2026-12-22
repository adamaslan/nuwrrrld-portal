# ── Archive bucket: a versioned copy of older gcp3 history ─────────────────
# Created alongside the lake. The old nwf-data-lake bucket is left in place
# and is not deleted; its contents are copied here, not moved.
variable "archive_bucket_name" {
  description = "Globally unique name of the versioned archive bucket."
  type        = string
  default     = "ttb-lang1-nwf-archive"
}

resource "google_storage_bucket" "archive" {
  name                        = var.archive_bucket_name
  location                    = upper(var.region)
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  # Overwritten or deleted objects are kept as noncurrent versions until they
  # are explicitly deleted or removed by a lifecycle rule. No lifecycle rule
  # is configured here, so there is no automatic expiry.
  versioning {
    enabled = true
  }

  labels     = { app = "nuwrrrld", purpose = "archive" }
  depends_on = [google_project_service.apis]

  lifecycle {
    prevent_destroy = true # archive copies are not disposable
  }
}
