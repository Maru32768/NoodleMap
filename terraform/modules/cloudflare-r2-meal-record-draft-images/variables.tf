variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare account ID that owns the private draft meal record images bucket."
}

variable "bucket_name" {
  type        = string
  description = "Private R2 bucket for unpublished draft meal record images (MEAL_RECORD_DRAFT_IMAGES_R2_BUCKET)."
  default     = "noodle-map-meal-record-draft-images"
}

variable "bucket_location" {
  type        = string
  description = "Best-effort R2 bucket location hint."
  default     = "apac"

  validation {
    condition     = contains(["apac", "eeur", "enam", "weur", "wnam", "oc"], var.bucket_location)
    error_message = "bucket_location must be one of apac, eeur, enam, weur, wnam, or oc."
  }
}
