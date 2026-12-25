# Database snapshots contain private application data. Do not attach a public domain.
resource "cloudflare_r2_bucket" "backups" {
  account_id    = var.cloudflare_account_id
  name          = var.bucket_name
  location      = var.bucket_location
  storage_class = "Standard"

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_r2_bucket_lifecycle" "backups" {
  account_id  = var.cloudflare_account_id
  bucket_name = cloudflare_r2_bucket.backups.name
  rules = [
    {
      id         = "expire-database-backups"
      enabled    = true
      conditions = { prefix = "db-backup/" }
      delete_objects_transition = {
        condition = { type = "Age", max_age = 90 * 24 * 60 * 60 }
      }
    },
    {
      id         = "abort-incomplete-uploads"
      enabled    = true
      conditions = { prefix = "" }
      abort_multipart_uploads_transition = {
        condition = { type = "Age", max_age = 7 * 24 * 60 * 60 }
      }
    }
  ]
}
