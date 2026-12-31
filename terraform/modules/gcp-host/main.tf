locals {
  services = toset([
    "artifactregistry.googleapis.com",
    "compute.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "iap.googleapis.com",
    "oslogin.googleapis.com",
    "storage.googleapis.com",
    "sts.googleapis.com",
  ])
}

resource "google_project_service" "enabled" {
  for_each = local.services

  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

# Dedicated VPC avoids GCP's default network rules that open TCP 22 to 0.0.0.0/0.
resource "google_compute_network" "vpc" {
  project                 = var.project_id
  name                    = "noodle-map-vpc"
  auto_create_subnetworks = false

  depends_on = [google_project_service.enabled["compute.googleapis.com"]]
}

resource "google_compute_subnetwork" "subnet" {
  project                  = var.project_id
  name                     = "noodle-map-subnet"
  region                   = var.region
  network                  = google_compute_network.vpc.id
  ip_cidr_range            = "10.10.0.0/24"
  private_ip_google_access = true
}

resource "google_compute_firewall" "allow_iap_ssh" {
  project = var.project_id
  name    = "noodle-map-allow-iap-ssh"
  network = google_compute_network.vpc.name

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }

  source_ranges = ["35.235.240.0/20"]
  target_tags   = ["noodle-map-web"]
}

resource "google_compute_firewall" "allow_cloudflare_https" {
  project = var.project_id
  name    = "noodle-map-allow-cloudflare-https"
  network = google_compute_network.vpc.name

  allow {
    protocol = "tcp"
    ports    = ["443"]
  }

  source_ranges = var.cloudflare_ipv4_cidrs
  target_tags   = ["noodle-map-web"]
}

resource "google_compute_address" "web" {
  project      = var.project_id
  name         = "noodle-map-ip"
  region       = var.region
  network_tier = "PREMIUM"

  depends_on = [google_project_service.enabled["compute.googleapis.com"]]
}

resource "google_compute_disk" "data" {
  project = var.project_id
  name    = "noodle-map-data"
  zone    = var.zone
  type    = "pd-balanced"
  size    = var.data_disk_size_gb

  depends_on = [google_project_service.enabled["compute.googleapis.com"]]

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_artifact_registry_repository" "docker" {
  project                = var.project_id
  location               = var.region
  repository_id          = "noodle-map"
  format                 = "DOCKER"
  cleanup_policy_dry_run = false

  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 5
    }
  }

  # KEEP alone never removes artifacts; pair it with DELETE for versions older than 24h.
  cleanup_policies {
    id     = "delete-older"
    action = "DELETE"
    condition {
      tag_state  = "ANY"
      older_than = "86400s"
    }
  }

  depends_on = [google_project_service.enabled["artifactregistry.googleapis.com"]]
}

resource "google_service_account" "vm" {
  project      = var.project_id
  account_id   = "noodle-map-vm"
  display_name = "NoodleMap GCE VM runtime"

  depends_on = [google_project_service.enabled["iam.googleapis.com"]]
}

resource "google_artifact_registry_repository_iam_member" "vm_reader" {
  project    = var.project_id
  location   = google_artifact_registry_repository.docker.location
  repository = google_artifact_registry_repository.docker.name
  role       = "roles/artifactregistry.reader"
  member     = "serviceAccount:${google_service_account.vm.email}"
}

resource "google_project_iam_member" "vm_log_writer" {
  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.vm.email}"
}

resource "google_compute_instance" "web" {
  project                   = var.project_id
  name                      = "noodle-map-vm"
  zone                      = var.zone
  machine_type              = var.machine_type
  allow_stopping_for_update = true
  tags                      = ["noodle-map-web"]

  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-12"
      type  = "pd-balanced"
      size  = var.boot_disk_size_gb
    }
  }

  attached_disk {
    source      = google_compute_disk.data.id
    device_name = "noodle-map-data"
  }

  network_interface {
    subnetwork = google_compute_subnetwork.subnet.id
    access_config {
      nat_ip       = google_compute_address.web.address
      network_tier = "PREMIUM"
    }
  }

  # Use metadata map instead of metadata_startup_script: the latter forces VM replacement
  # on edits, which scripts/deploy-terraform.mjs rejects in CI.
  metadata = {
    enable-oslogin = "TRUE"
    startup-script = file("${path.module}/startup.sh")
  }

  service_account {
    email  = google_service_account.vm.email
    scopes = ["https://www.googleapis.com/auth/cloud-platform"]
  }

  lifecycle {
    # Pin the initial boot image so monthly Debian image publishes do not plan a VM replacement;
    # unattended-upgrades patches the running OS in place.
    ignore_changes = [boot_disk[0].initialize_params[0].image]
  }
}

resource "google_iam_workload_identity_pool" "github" {
  project                   = var.project_id
  workload_identity_pool_id = "github-actions"
  display_name              = "GitHub Actions"

  depends_on = [
    google_project_service.enabled["iam.googleapis.com"],
    google_project_service.enabled["sts.googleapis.com"],
  ]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  project                            = var.project_id
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  display_name                       = "GitHub OIDC"

  attribute_mapping = {
    "google.subject"                = "assertion.sub"
    "attribute.repository"          = "assertion.repository"
    "attribute.repository_id"       = "assertion.repository_id"
    "attribute.repository_owner_id" = "assertion.repository_owner_id"
    "attribute.ref"                 = "assertion.ref"
    # Jobs without `environment:` omit the claim from the GitHub OIDC token, failing an unguarded lookup.
    "attribute.environment" = "has(assertion.environment) ? assertion.environment : \"\""
  }

  attribute_condition = "assertion.repository_owner_id == \"${var.github_repository_owner_id}\" && assertion.repository_id == \"${var.github_repository_id}\" && assertion.ref == \"refs/heads/master\""

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account" "ci_terraform" {
  project      = var.project_id
  account_id   = "noodle-map-ci-tf"
  display_name = "NoodleMap CI Terraform"

  depends_on = [google_project_service.enabled["iam.googleapis.com"]]
}

locals {
  ci_terraform_roles = toset([
    "roles/artifactregistry.admin",
    "roles/compute.admin",
    "roles/iam.serviceAccountAdmin",
    "roles/iam.serviceAccountUser",
    "roles/iam.workloadIdentityPoolAdmin",
    "roles/iap.admin",
    "roles/resourcemanager.projectIamAdmin",
    "roles/serviceusage.serviceUsageAdmin",
    "roles/storage.admin",
  ])
}

resource "google_project_iam_member" "ci_terraform_roles" {
  for_each = local.ci_terraform_roles

  project = var.project_id
  role    = each.value
  member  = "serviceAccount:${google_service_account.ci_terraform.email}"
}

resource "google_service_account_iam_member" "ci_terraform_wif" {
  service_account_id = google_service_account.ci_terraform.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.environment/terraform"

  depends_on = [google_project_service.enabled["iamcredentials.googleapis.com"]]
}

resource "google_service_account" "ci_deploy" {
  project      = var.project_id
  account_id   = "noodle-map-ci-deploy"
  display_name = "NoodleMap CI Deploy"

  depends_on = [google_project_service.enabled["iam.googleapis.com"]]
}

resource "google_artifact_registry_repository_iam_member" "ci_deploy_writer" {
  project    = var.project_id
  location   = google_artifact_registry_repository.docker.location
  repository = google_artifact_registry_repository.docker.name
  role       = "roles/artifactregistry.writer"
  member     = "serviceAccount:${google_service_account.ci_deploy.email}"
}

resource "google_compute_instance_iam_member" "ci_deploy_os_admin" {
  project       = var.project_id
  zone          = google_compute_instance.web.zone
  instance_name = google_compute_instance.web.name
  role          = "roles/compute.osAdminLogin"
  member        = "serviceAccount:${google_service_account.ci_deploy.email}"

  depends_on = [google_project_service.enabled["oslogin.googleapis.com"]]
}

resource "google_iap_tunnel_instance_iam_member" "ci_deploy_iap" {
  project  = var.project_id
  zone     = google_compute_instance.web.zone
  instance = google_compute_instance.web.name
  role     = "roles/iap.tunnelResourceAccessor"
  member   = "serviceAccount:${google_service_account.ci_deploy.email}"

  depends_on = [google_project_service.enabled["iap.googleapis.com"]]
}

resource "google_project_iam_member" "ci_deploy_compute_viewer" {
  project = var.project_id
  role    = "roles/compute.viewer"
  member  = "serviceAccount:${google_service_account.ci_deploy.email}"
}

resource "google_service_account_iam_member" "ci_deploy_vm_sa_user" {
  service_account_id = google_service_account.vm.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.ci_deploy.email}"
}

resource "google_service_account_iam_member" "ci_deploy_wif" {
  service_account_id = google_service_account.ci_deploy.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repository}"

  depends_on = [google_project_service.enabled["iamcredentials.googleapis.com"]]
}
