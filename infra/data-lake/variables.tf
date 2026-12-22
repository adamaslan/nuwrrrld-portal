variable "project_id" {
  description = "GCP project that holds the lake. Set in terraform.tfvars (gitignored)."
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "project_id must be a GCP project ID, not a name or number."
  }
}

variable "billing_account" {
  description = "Billing account ID (XXXXXX-XXXXXX-XXXXXX), for the budget alert. Set in terraform.tfvars."
  type        = string
  validation {
    condition     = can(regex("^[A-F0-9]{6}-[A-F0-9]{6}-[A-F0-9]{6}$", var.billing_account))
    error_message = "billing_account must look like XXXXXX-XXXXXX-XXXXXX, without the billingAccounts/ prefix."
  }
}

variable "region" {
  description = "Must be a free-tier Cloud Storage region: us-east1, us-west1 or us-central1."
  type        = string
  default     = "us-east1"
  validation {
    condition     = contains(["us-east1", "us-west1", "us-central1"], var.region)
    error_message = "Only us-east1, us-west1 and us-central1 are in the Cloud Storage free tier."
  }
}

variable "bucket_name" {
  description = "Globally unique lake bucket name."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9_-]{1,61}[a-z0-9]$", var.bucket_name))
    error_message = "bucket_name must be 3-63 lowercase letters, digits, hyphens or underscores."
  }
}

variable "github_repository" {
  description = "owner/repo allowed to assume the lake writer through OIDC (display only; trust is on the numeric IDs)."
  type        = string
  default     = "adamaslan/nuwrrrld-portal"
}

variable "github_owner_id" {
  description = "Numeric GitHub owner ID (stable even if the login is renamed)."
  type        = string
  validation {
    condition     = can(regex("^[0-9]+$", var.github_owner_id))
    error_message = "github_owner_id must be numeric."
  }
}

variable "github_repository_id" {
  description = "Numeric GitHub repository ID (stable even if the repo is renamed or transferred)."
  type        = string
  validation {
    condition     = can(regex("^[0-9]+$", var.github_repository_id))
    error_message = "github_repository_id must be numeric."
  }
}

variable "wif_pool_id" {
  description = "Workload identity pool ID. Must not collide with an existing or soft-deleted pool (IDs stay reserved for 30 days after deletion)."
  type        = string
  default     = "nwf-lake-github"
}

variable "budget_alert_usd" {
  description = "Alert when monthly spend passes this many whole dollars."
  type        = number
  default     = 1
  validation {
    condition     = var.budget_alert_usd >= 1 && floor(var.budget_alert_usd) == var.budget_alert_usd
    error_message = "budget_alert_usd must be a whole number of dollars, 1 or more."
  }
}

variable "create_external_tables" {
  description = "Phase 4 switch, applied 2026-12-08. Keep true: false plans the destruction of the live tables."
  type        = bool
  default     = true
}

variable "gold_tables" {
  description = "gold/ prefixes exposed as BigQuery external tables. Must match the export script's gold targets."
  type        = list(string)
  default     = ["engine_hits_outcomes", "news_score_outcomes", "followed_ticker_scores", "daily_bars", "engine_structure"]
}

variable "create_user_ideas" {
  description = "Phase 6 switch (T6: consent and pseudonymization must be cleared by Adam first)."
  type        = bool
  default     = false
}

variable "create_budget" {
  description = "Budget alert switch. Off until the project's current spend is measured, because the threshold must be that spend plus the alert amount (plan Phase 0.5)."
  type        = bool
  default     = true
}
