data "google_project" "this" {}

resource "google_billing_budget" "free_tier_guard" {
  count           = var.create_budget ? 1 : 0
  billing_account = var.billing_account
  display_name    = "nuwrrrld free-tier guard"

  budget_filter {
    projects               = ["projects/${data.google_project.this.number}"]
    credit_types_treatment = "INCLUDE_ALL_CREDITS" # free-tier usage nets to $0
  }

  amount {
    specified_amount {
      currency_code = "USD"
      units         = tostring(var.budget_alert_usd)
    }
  }

  threshold_rules { threshold_percent = 0.5 }
  threshold_rules { threshold_percent = 1.0 }
  threshold_rules {
    threshold_percent = 1.0
    spend_basis       = "FORECASTED_SPEND"
  }

  depends_on = [google_project_service.apis]
}
