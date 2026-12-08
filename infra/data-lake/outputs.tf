output "lake_bucket" { value = google_storage_bucket.lake.name }
output "bq_dataset" { value = google_bigquery_dataset.lake.dataset_id }
output "writer_service_account" { value = google_service_account.writer.email }
output "reader_service_account" { value = google_service_account.reader.email }
output "wif_provider" {
  description = "Value for the workload_identity_provider input of google-github-actions/auth."
  value       = google_iam_workload_identity_pool_provider.github.name
}
