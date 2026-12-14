# Golden-signal monitoring for the NWF Cloud Run surfaces.
#
# Covers the four golden signals (latency, traffic, errors, saturation) for
# the existing gcp3-backend Cloud Run service using only native
# run.googleapis.com metrics, which Cloud Run emits with no custom
# instrumentation. Metric type strings verified 2026-12-14 against Google's
# cloud-run-alert-configuration reference (google/skills repo) and the Cloud
# Run monitoring docs: request_count, request_latencies,
# container/cpu/utilizations, container/memory/utilizations.
#
# Scope note: this root still does not manage the gcp3-backend service
# itself (see infra/README.md). Dashboards and alert policies only READ its
# metrics; nothing here changes the service, its deploys, or its traffic.
#
# Native GCP service metrics can take 1-4 minutes to appear in charts and
# alert evaluations. That delay is a property of the metrics, not a bug in
# these resources.

variable "golden_signal_alerts_enabled" {
  description = "Opt in to the new golden-signal policies. Leave false for the dashboard-only rollout."
  type        = bool
  default     = false
  nullable    = false
}

locals {
  # The live backend service, in var.slot_project_id (ttb-lang1).
  backend_service_name = "gcp3-backend"
}

# One dashboard, all four signals on a shared timeline, so a latency spike
# can be lined up visually against traffic, 5xx and CPU/memory.
resource "google_monitoring_dashboard" "nwf_golden_signals" {
  project = var.slot_project_id

  dashboard_json = jsonencode({
    displayName = "NWF golden signals: ${local.backend_service_name}"
    gridLayout = {
      columns = 2
      widgets = [
        {
          title = "Traffic: requests/s by response code class"
          xyChart = {
            dataSets = [{
              timeSeriesQuery = {
                timeSeriesFilter = {
                  filter = "metric.type=\"run.googleapis.com/request_count\" resource.type=\"cloud_run_revision\" resource.label.\"project_id\"=\"${var.slot_project_id}\" resource.label.\"service_name\"=\"${local.backend_service_name}\""
                  aggregation = {
                    alignmentPeriod    = "60s"
                    perSeriesAligner   = "ALIGN_RATE"
                    crossSeriesReducer = "REDUCE_SUM"
                    groupByFields      = ["metric.label.\"response_code_class\""]
                  }
                }
              }
              plotType = "LINE"
            }]
          }
        },
        {
          title = "Errors: 5xx requests/s"
          xyChart = {
            dataSets = [{
              timeSeriesQuery = {
                timeSeriesFilter = {
                  filter = "metric.type=\"run.googleapis.com/request_count\" resource.type=\"cloud_run_revision\" resource.label.\"project_id\"=\"${var.slot_project_id}\" resource.label.\"service_name\"=\"${local.backend_service_name}\" metric.label.\"response_code_class\"=\"5xx\""
                  aggregation = {
                    alignmentPeriod    = "60s"
                    perSeriesAligner   = "ALIGN_RATE"
                    crossSeriesReducer = "REDUCE_SUM"
                  }
                }
              }
              plotType = "LINE"
            }]
          }
        },
        {
          # Successful-request latency only: 5xx latency would distort the
          # user-experience percentile.
          title = "Latency: p95/p99 of successful requests by series (ms)"
          xyChart = {
            dataSets = [
              {
                timeSeriesQuery = {
                  timeSeriesFilter = {
                    filter = "metric.type=\"run.googleapis.com/request_latencies\" resource.type=\"cloud_run_revision\" resource.label.\"project_id\"=\"${var.slot_project_id}\" resource.label.\"service_name\"=\"${local.backend_service_name}\" metric.label.\"response_code_class\"=\"2xx\""
                    aggregation = {
                      alignmentPeriod  = "60s"
                      perSeriesAligner = "ALIGN_PERCENTILE_99"
                    }
                  }
                }
                plotType = "LINE"
              },
              {
                timeSeriesQuery = {
                  timeSeriesFilter = {
                    filter = "metric.type=\"run.googleapis.com/request_latencies\" resource.type=\"cloud_run_revision\" resource.label.\"project_id\"=\"${var.slot_project_id}\" resource.label.\"service_name\"=\"${local.backend_service_name}\" metric.label.\"response_code_class\"=\"2xx\""
                    aggregation = {
                      alignmentPeriod  = "60s"
                      perSeriesAligner = "ALIGN_PERCENTILE_95"
                    }
                  }
                }
                plotType = "LINE"
              }
            ]
          }
        },
        {
          title = "Saturation: container CPU and memory utilization (p99)"
          xyChart = {
            dataSets = [
              {
                timeSeriesQuery = {
                  timeSeriesFilter = {
                    filter = "metric.type=\"run.googleapis.com/container/cpu/utilizations\" resource.type=\"cloud_run_revision\" resource.label.\"project_id\"=\"${var.slot_project_id}\" resource.label.\"service_name\"=\"${local.backend_service_name}\""
                    aggregation = {
                      alignmentPeriod    = "60s"
                      perSeriesAligner   = "ALIGN_PERCENTILE_99"
                      crossSeriesReducer = "REDUCE_MAX"
                    }
                  }
                }
                plotType = "LINE"
              },
              {
                timeSeriesQuery = {
                  timeSeriesFilter = {
                    filter = "metric.type=\"run.googleapis.com/container/memory/utilizations\" resource.type=\"cloud_run_revision\" resource.label.\"project_id\"=\"${var.slot_project_id}\" resource.label.\"service_name\"=\"${local.backend_service_name}\""
                    aggregation = {
                      alignmentPeriod    = "60s"
                      perSeriesAligner   = "ALIGN_PERCENTILE_99"
                      crossSeriesReducer = "REDUCE_MAX"
                    }
                  }
                }
                plotType = "LINE"
              }
            ]
          }
        }
      ]
    }
  })

  depends_on = [google_project_service.monitoring]
}

# Errors: 5xx share of all requests above 5% for 5 minutes (starter threshold, not a burn-rate alert).
resource "google_monitoring_alert_policy" "nwf_backend_5xx_ratio" {
  count = var.golden_signal_alerts_enabled ? 1 : 0

  project      = var.slot_project_id
  display_name = "NWF ${local.backend_service_name}: 5xx ratio above 5% for 5m"
  combiner     = "OR"

  conditions {
    display_name = "5xx / all requests > 0.05 over 5m"
    condition_prometheus_query_language {
      query               = <<-EOT
        (
          sum(rate(run_googleapis_com:request_count{monitored_resource="cloud_run_revision",project_id="${var.slot_project_id}",service_name="${local.backend_service_name}",response_code_class="5xx"}[5m]))
          /
          sum(rate(run_googleapis_com:request_count{monitored_resource="cloud_run_revision",project_id="${var.slot_project_id}",service_name="${local.backend_service_name}"}[5m]))
        ) > 0.05
        and
        sum(rate(run_googleapis_com:request_count{monitored_resource="cloud_run_revision",project_id="${var.slot_project_id}",service_name="${local.backend_service_name}"}[5m])) > 0
      EOT
      duration            = "300s"
      evaluation_interval = "60s"
    }
  }

  notification_channels = [for k, v in google_monitoring_notification_channel.alert_email : v.id]

  alert_strategy {
    auto_close = "1800s"
  }

  depends_on = [google_project_service.monitoring]
}

# Latency: p99 of successful requests above 2s for 5 minutes. The budget is a
# starting point, not a measured SLO; tune against observed p99 before
# treating a firing alert as user-facing.
resource "google_monitoring_alert_policy" "nwf_backend_latency_p99" {
  count = var.golden_signal_alerts_enabled ? 1 : 0

  project      = var.slot_project_id
  display_name = "NWF ${local.backend_service_name}: p99 latency above 2s for 5m"
  combiner     = "OR"

  conditions {
    display_name = "p99 request_latencies (2xx) > 2000ms over 5m"
    condition_threshold {
      filter     = "metric.type=\"run.googleapis.com/request_latencies\" resource.type=\"cloud_run_revision\" resource.label.\"project_id\"=\"${var.slot_project_id}\" resource.label.\"service_name\"=\"${local.backend_service_name}\" metric.label.\"response_code_class\"=\"2xx\""
      duration   = "300s"
      comparison = "COMPARISON_GT"
      # request_latencies is recorded in milliseconds.
      threshold_value = 2000
      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_PERCENTILE_99"
      }
    }
  }

  notification_channels = [for k, v in google_monitoring_notification_channel.alert_email : v.id]

  alert_strategy {
    auto_close = "1800s"
  }

  depends_on = [google_project_service.monitoring]
}

# Saturation: container CPU or memory utilization p99 above 90% for 10
# minutes. Sustained memory near 1.0 precedes OOM kills; sustained CPU near
# 1.0 on a request-bound service precedes throttling and latency.
resource "google_monitoring_alert_policy" "nwf_backend_saturation" {
  count = var.golden_signal_alerts_enabled ? 1 : 0

  project      = var.slot_project_id
  display_name = "NWF ${local.backend_service_name}: container saturation above 90% for 10m"
  combiner     = "OR"

  conditions {
    display_name = "CPU utilization p99 > 0.9 over 10m"
    condition_threshold {
      filter          = "metric.type=\"run.googleapis.com/container/cpu/utilizations\" resource.type=\"cloud_run_revision\" resource.label.\"project_id\"=\"${var.slot_project_id}\" resource.label.\"service_name\"=\"${local.backend_service_name}\""
      duration        = "600s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0.9
      aggregations {
        alignment_period     = "60s"
        per_series_aligner   = "ALIGN_PERCENTILE_99"
        cross_series_reducer = "REDUCE_MAX"
      }
    }
  }

  conditions {
    display_name = "Memory utilization p99 > 0.9 over 10m"
    condition_threshold {
      filter          = "metric.type=\"run.googleapis.com/container/memory/utilizations\" resource.type=\"cloud_run_revision\" resource.label.\"project_id\"=\"${var.slot_project_id}\" resource.label.\"service_name\"=\"${local.backend_service_name}\""
      duration        = "600s"
      comparison      = "COMPARISON_GT"
      threshold_value = 0.9
      aggregations {
        alignment_period     = "60s"
        per_series_aligner   = "ALIGN_PERCENTILE_99"
        cross_series_reducer = "REDUCE_MAX"
      }
    }
  }

  notification_channels = [for k, v in google_monitoring_notification_channel.alert_email : v.id]

  alert_strategy {
    auto_close = "1800s"
  }

  depends_on = [google_project_service.monitoring]
}

# Hydration job (only exists once hydration_enabled): alert when an execution
# completes with a failed result. Jobs emit execution metrics, not request
# metrics, so the four-signal dashboard does not apply to them.
resource "google_monitoring_alert_policy" "nwf_hydration_failed_executions" {
  count = (var.golden_signal_alerts_enabled && local.hydration_enabled == 1) ? 1 : 0

  project      = var.slot_project_id
  display_name = "NWF hydration job: failed execution"
  combiner     = "OR"

  conditions {
    display_name = "Any failed execution in the last 15 minutes"
    condition_prometheus_query_language {
      query               = <<-EOT
        sum(increase(run_googleapis_com:job_completed_execution_count{monitored_resource="cloud_run_job",project_id="${var.slot_project_id}",job_name="${local.hydration_job_name}",result="failed"}[15m])) > 0
      EOT
      duration            = "0s"
      evaluation_interval = "60s"
    }
  }

  notification_channels = [for k, v in google_monitoring_notification_channel.alert_email : v.id]

  alert_strategy {
    auto_close = "86400s"
  }

  depends_on = [google_project_service.monitoring]
}
