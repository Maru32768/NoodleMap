output "external_ip" {
  value = google_compute_address.web.address
}

output "instance_name" {
  value = google_compute_instance.web.name
}

output "artifact_registry_repository" {
  value = "${google_artifact_registry_repository.docker.location}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.docker.repository_id}"
}

output "wif_provider_name" {
  value = google_iam_workload_identity_pool_provider.github.name
}

output "terraform_service_account_email" {
  value = google_service_account.ci_terraform.email
}

output "deploy_service_account_email" {
  value = google_service_account.ci_deploy.email
}
