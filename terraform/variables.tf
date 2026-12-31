variable "enable_gcp" {
  type        = bool
  description = "Provision the Google Cloud host module. Leave false until local WIF bootstrap is applied."
  default     = false
}

variable "gcp_project_id" {
  type        = string
  description = "Google Cloud project ID that hosts the GCE instance and Artifact Registry."
  default     = "alpine-keep-446207-e3"
}

variable "gcp_region" {
  type        = string
  description = "Google Cloud region for regional resources."
  default     = "asia-northeast1"
}

variable "gcp_zone" {
  type        = string
  description = "Google Cloud zone for the GCE VM and persistent disks."
  default     = "asia-northeast1-a"
}

variable "backend_origin" {
  type        = string
  description = "Origin URL from which edge/og-worker.js fetches /api/v1/og/* metadata."
  default     = "https://noodle-map-backend.onrender.com"
}

variable "discord_webhook_url" {
  type        = string
  description = "Discord webhook that edge/monitor-worker.js posts alerts to."
  sensitive   = true

  validation {
    condition     = startswith(var.discord_webhook_url, "https://discord.com/api/webhooks/")
    error_message = "Set TF_VAR_discord_webhook_url to the Discord webhook URL for alerts."
  }
}
