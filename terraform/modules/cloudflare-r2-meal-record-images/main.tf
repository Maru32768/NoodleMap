resource "cloudflare_r2_bucket" "meal_record_images" {
  account_id    = var.cloudflare_account_id
  name          = var.bucket_name
  location      = var.bucket_location
  storage_class = "Standard"

  lifecycle {
    prevent_destroy = true
  }
}

# The app's service worker keeps thumbnails with CORS requests: opaque responses would count several MB each against
# the site's storage quota.
resource "cloudflare_r2_bucket_cors" "meal_record_images" {
  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.meal_record_images.name

  rules = [
    {
      id = "Allow noodle-map image reads"
      allowed = {
        methods = ["GET", "HEAD"]
        origins = var.allowed_origins
      }
      max_age_seconds = 7200
    },
  ]
}

resource "cloudflare_r2_custom_domain" "meal_record_images" {
  account_id  = var.cloudflare_account_id
  zone_id     = var.cloudflare_zone_id
  bucket_name = cloudflare_r2_bucket.meal_record_images.name
  domain      = var.custom_domain
  enabled     = true
  min_tls     = "1.2"
}
