variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare account ID that owns the Worker and its state bucket."
}

variable "cloudflare_zone_id" {
  type        = string
  description = "Cloudflare zone ID that holds var.hostname."
}

variable "script" {
  type        = string
  description = "The Worker's ES module source (edge/monitor-worker.js)."
}

variable "hostname" {
  type        = string
  description = "Hostname that the Worker checks from outside and receives the VM's reports on."
  default     = "noodle-map.marulabs.dev"
}

variable "vm_ip" {
  type        = string
  description = "The only address whose reports the Worker accepts. Empty refuses every report."
}

variable "discord_webhook_url" {
  type        = string
  description = "Discord webhook that the Worker posts alerts to."
  sensitive   = true
}
