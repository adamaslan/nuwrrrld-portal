terraform {
  required_version = ">= 1.5"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }
  # Phase 1 starts with local state. Step 1.8 moves it to GCS by replacing
  # this comment with:
  #   backend "gcs" {
  #     bucket = "<project>-tfstate"
  #     prefix = "data-lake"
  #   }
}

provider "google" {
  project               = var.project_id
  region                = var.region
  billing_project       = var.project_id
  user_project_override = true
}
