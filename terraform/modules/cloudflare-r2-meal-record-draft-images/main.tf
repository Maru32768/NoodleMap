# Draft meal record photos are admin-only private data. Do not attach a public domain.
resource "cloudflare_r2_bucket" "meal_record_draft_images" {
  account_id    = var.cloudflare_account_id
  name          = var.bucket_name
  location      = var.bucket_location
  storage_class = "Standard"

  lifecycle {
    prevent_destroy = true
  }
}
