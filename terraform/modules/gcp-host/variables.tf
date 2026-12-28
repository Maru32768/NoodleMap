variable "project_id" {
  type        = string
  description = "Google Cloud project ID."
}

variable "region" {
  type        = string
  description = "Google Cloud region for VPC subnetwork and Artifact Registry."
}

variable "zone" {
  type        = string
  description = "Google Cloud zone for the GCE VM and persistent disks."
}

variable "machine_type" {
  type        = string
  description = "GCE machine type."
  default     = "e2-micro"
}

variable "boot_disk_size_gb" {
  type        = number
  description = "Boot persistent disk size in GiB (minimum 10 GiB)."
  default     = 15
}

variable "data_disk_size_gb" {
  type        = number
  description = "SQLite data persistent disk size in GiB (minimum 10 GiB)."
  default     = 10
}

variable "github_repository" {
  type        = string
  description = "GitHub owner/repo allowed to authenticate via Workload Identity Federation."
  default     = "Maru32768/NoodleMap"
}

variable "github_repository_id" {
  type        = string
  description = "Immutable numeric GitHub repository ID for WIF attribute_condition."
  default     = "903411233"
}

variable "github_repository_owner_id" {
  type        = string
  description = "Immutable numeric GitHub owner ID for WIF attribute_condition."
  default     = "47784789"
}

variable "cloudflare_ipv4_cidrs" {
  type        = list(string)
  description = "Cloudflare IPv4 edge ranges permitted to reach TCP 443 (https://www.cloudflare.com/ips-v4)."
  default = [
    "173.245.48.0/20",
    "103.21.244.0/22",
    "103.22.200.0/22",
    "103.31.4.0/22",
    "141.101.64.0/18",
    "108.162.192.0/18",
    "190.93.240.0/20",
    "188.114.96.0/20",
    "197.234.240.0/22",
    "198.41.128.0/17",
    "162.158.0.0/15",
    "104.16.0.0/13",
    "104.24.0.0/14",
    "172.64.0.0/13",
    "131.0.72.0/22",
  ]
}
