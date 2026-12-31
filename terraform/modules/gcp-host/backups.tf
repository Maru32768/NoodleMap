# Copies made by deploy/backup/backup.sh. Deleted personal data must leave every backup within 90
# days, so both limits stay below that: a snapshot can be a day old when copied, and a deleted image
# leaves the mirror at the next daily run. Images outlast the snapshots that refer to them.

resource "google_storage_bucket" "db_backups" {
  project                     = var.project_id
  name                        = "noodle-map-db-backups"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  lifecycle_rule {
    condition {
      age = 88
    }
    action {
      type = "Delete"
    }
  }

  # Soft delete would keep expired snapshots longer. The VM can only create objects here.
  soft_delete_policy {
    retention_duration_seconds = 0
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.enabled["storage.googleapis.com"]]
}

resource "google_storage_bucket" "image_backups" {
  project                     = var.project_id
  name                        = "noodle-map-image-backups"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # Holds images that the mirror deleted or overwrote. Nobody can purge them early.
  soft_delete_policy {
    retention_duration_seconds = 89 * 24 * 60 * 60
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.enabled["storage.googleapis.com"]]
}

resource "google_storage_bucket_iam_member" "vm_db_backups_creator" {
  bucket = google_storage_bucket.db_backups.name
  role   = "roles/storage.objectCreator"
  member = "serviceAccount:${google_service_account.vm.email}"
}

resource "google_storage_bucket_iam_member" "vm_image_backups_user" {
  bucket = google_storage_bucket.image_backups.name
  role   = "roles/storage.objectUser"
  member = "serviceAccount:${google_service_account.vm.email}"
}
