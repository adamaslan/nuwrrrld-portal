variable "slot_project_id" {
  description = "Existing billed project hosting the NWF backend. The project guard currently permits only ttb-lang1."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.slot_project_id))
    error_message = "slot_project_id must be a valid GCP project ID."
  }
}

variable "region" {
  description = "Region for the new slot's Artifact Registry and artifact bucket."
  type        = string
}

variable "artifact_bucket_name" {
  description = "Globally unique bucket name prefix for slot artifacts. Each slot appends its name, for example -hydration. Not the Terraform state bucket."
  type        = string
}

variable "github_repository_id" {
  description = "Immutable numeric GitHub repository ID allowed to impersonate the deploy service account."
  type        = string

  validation {
    condition     = can(regex("^[0-9]+$", var.github_repository_id))
    error_message = "github_repository_id must contain only digits."
  }
}

variable "github_owner_id" {
  description = "Immutable numeric GitHub owner ID for the trusted repository."
  type        = string

  validation {
    condition     = can(regex("^[0-9]+$", var.github_owner_id))
    error_message = "github_owner_id must contain only digits."
  }
}

variable "hydration_image_digest" {
  description = "Tested sha256 digest of the hydration image, for example sha256:abc... . Empty until an image is built and tested; the job and schedules are not created while empty."
  type        = string
  default     = ""

  validation {
    condition     = var.hydration_image_digest == "" || can(regex("^sha256:[0-9a-f]{64}$", var.hydration_image_digest))
    error_message = "hydration_image_digest must be empty or a sha256 digest."
  }
}

variable "hydration_image_name" {
  description = "Container image name within the hydration Artifact Registry repository."
  type        = string
  default     = "hydration-worker"

  validation {
    condition     = can(regex("^[a-z0-9]+([._-][a-z0-9]+)*$", var.hydration_image_name))
    error_message = "hydration_image_name must be a lowercase container image name."
  }
}

variable "hydration_live" {
  description = "Allow production writes, initially only from a manually triggered canary. Does not unpause schedules."
  type        = bool
  default     = false
}

variable "hydration_schedules_active" {
  description = "Unpause the three automatic schedules only after the write canary and GitHub cutover. Also requires hydration_live."
  type        = bool
  default     = false
}

variable "backup_live" {
  description = "Let the independent nwf-backup job write to CockroachDB, and unpause its schedule."
  type        = bool
  default     = false
}

variable "backup_schedule" {
  description = "Cron time (America/New_York) for the independent backup, after the close run and its retry."
  type        = string
  default     = "30 17 * * 1-5"
}

variable "hydration_portal_url" {
  description = "Portal that hydration posts to."
  type        = string
  default     = "https://financial.nuwrrrld.com"

  validation {
    condition     = can(regex("^https://[^/]+$", var.hydration_portal_url))
    error_message = "hydration_portal_url must be an https origin without a path; the push secret is sent to it."
  }
}

variable "hydration_secrets_ready" {
  description = "Set true only after the exact enabled version for each of the five secrets used by the hydration job is recorded in hydration_secret_versions."
  type        = bool
  default     = false
}

variable "hydration_secret_versions" {
  description = "Explicit enabled Secret Manager version numbers used by the hydration job. Keep empty until all five exact versions are verified."
  type = object({
    alpaca_api_key         = string
    alpaca_api_secret      = string
    source_database_url    = string
    hydration_push_secret  = string
    cockroach_database_url = string
  })
  default = {
    alpaca_api_key         = ""
    alpaca_api_secret      = ""
    source_database_url    = ""
    hydration_push_secret  = ""
    cockroach_database_url = ""
  }

  validation {
    condition     = alltrue([for version in values(var.hydration_secret_versions) : version == "" || can(regex("^[1-9][0-9]*$", version))])
    error_message = "Each hydration secret version must be empty or a positive numeric version number."
  }
}

variable "hydration_schedules" {
  description = "Cron times (America/New_York) for the three weekday runs. morning and midday store partial bars; close runs the full chain. All three end with the CockroachDB copy. Holidays skip before any fetch."
  type        = map(string)
  default = {
    morning = "50 9 * * 1-5"
    midday  = "20 12 * * 1-5"
    close   = "20 16 * * 1-5"
  }
}

variable "alert_emails" {
  description = "Shared distribution list for slot Monitoring alerts. Set in the local, ignored terraform.tfvars."
  type        = list(string)

  validation {
    condition     = length(var.alert_emails) > 0 && alltrue([for address in var.alert_emails : can(regex("^[^@\\s]+@[^@\\s]+$", address))])
    error_message = "alert_emails must contain at least one well-formed email address."
  }
}

variable "github_ref" {
  description = "Only this trusted Git ref may exchange GitHub OIDC tokens."
  type        = string
  default     = "refs/heads/main"

  validation {
    condition     = can(regex("^refs/heads/[A-Za-z0-9._/-]+$", var.github_ref))
    error_message = "github_ref must be a branch ref such as refs/heads/main."
  }
}
