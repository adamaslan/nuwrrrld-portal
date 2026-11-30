variable "project_id" { type = string }
variable "region" { type = string }
variable "result_bucket_name" { type = string }
variable "watchdog_image" { type = string }
variable "alert_email" {
  type      = string
  sensitive = true
}
variable "github_wif_principal" {
  type        = string
  description = "Restricted principalSet for the approved GitHub repository/ref; existing WIF provider is supplied externally."
}
variable "deadline_hour_utc" {
  type    = number
  default = 23
  validation {
    condition     = var.deadline_hour_utc >= 0 && var.deadline_hour_utc <= 23
    error_message = "Deadline hour must be between 0 and 23."
  }
}
