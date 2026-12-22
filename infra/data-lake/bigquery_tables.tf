# Phase 4. Off until the export has written a file under EVERY gold prefix,
# because autodetect reads a file to build the schema; one empty prefix
# fails the whole apply.
resource "google_bigquery_table" "gold" {
  for_each            = var.create_external_tables ? toset(var.gold_tables) : toset([])
  dataset_id          = google_bigquery_dataset.lake.dataset_id
  table_id            = each.key
  deletion_protection = true

  lifecycle {
    prevent_destroy = true # fail at plan time, before deletion_protection has to
  }

  external_data_configuration {
    autodetect    = true
    source_format = "PARQUET"
    source_uris   = ["gs://${google_storage_bucket.lake.name}/gold/${each.key}/*"]

    hive_partitioning_options {
      mode                     = "AUTO"
      source_uri_prefix        = "gs://${google_storage_bucket.lake.name}/gold/${each.key}/"
      require_partition_filter = true # every query must name a year/month: keeps scans small
    }
  }
}

# Phase 6. Native table, so a privacy request can DELETE rows.
resource "google_bigquery_table" "user_ideas" {
  count               = var.create_user_ideas ? 1 : 0
  dataset_id          = google_bigquery_dataset.lake.dataset_id
  table_id            = "user_ideas"
  deletion_protection = true

  time_partitioning {
    type  = "MONTH"
    field = "as_of"
  }

  schema = jsonencode([
    { name = "id", type = "STRING", mode = "REQUIRED" },
    { name = "user_ref", type = "STRING", mode = "REQUIRED", description = "HMAC of the Clerk user id; never the raw id" },
    { name = "ticker", type = "STRING", mode = "REQUIRED" },
    { name = "direction", type = "STRING", mode = "REQUIRED" },
    { name = "confidence", type = "STRING", mode = "NULLABLE" },
    { name = "horizon", type = "STRING", mode = "NULLABLE" },
    { name = "entry_ref_price", type = "NUMERIC", mode = "NULLABLE" },
    { name = "invalidation", type = "STRING", mode = "NULLABLE" },
    { name = "as_of", type = "TIMESTAMP", mode = "REQUIRED", description = "server time at submit" },
    { name = "consent_version", type = "STRING", mode = "REQUIRED" },
    { name = "visibility", type = "STRING", mode = "REQUIRED" },
    { name = "supersedes", type = "STRING", mode = "NULLABLE" },
  ])
}
