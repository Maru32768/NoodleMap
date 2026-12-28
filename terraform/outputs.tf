output "basemap_bucket_name" {
  value = module.basemap_r2.bucket_name
}

output "basemap_custom_domain" {
  value = module.basemap_r2.custom_domain
}

output "basemap_pmtiles_url" {
  value = module.basemap_r2.pmtiles_url
}

output "og_images_bucket_name" {
  value = module.og_images_r2.bucket_name
}

output "og_images_public_base_url" {
  value = module.og_images_r2.public_base_url
}

output "meal_record_images_bucket_name" {
  value = module.meal_record_images_r2.bucket_name
}

output "meal_record_images_public_base_url" {
  value = module.meal_record_images_r2.public_base_url
}

output "backups_bucket_name" {
  value = module.backups_r2.bucket_name
}

output "meal_record_draft_images_bucket_name" {
  value = module.meal_record_draft_images_r2.bucket_name
}

output "gcp_external_ip" {
  value = var.enable_gcp ? module.gcp_host[0].external_ip : null
}

output "gcp_instance_name" {
  value = var.enable_gcp ? module.gcp_host[0].instance_name : null
}

output "gcp_artifact_registry_repository" {
  value = var.enable_gcp ? module.gcp_host[0].artifact_registry_repository : null
}

output "gcp_wif_provider_name" {
  value = var.enable_gcp ? module.gcp_host[0].wif_provider_name : null
}

output "gcp_terraform_service_account_email" {
  value = var.enable_gcp ? module.gcp_host[0].terraform_service_account_email : null
}

output "gcp_deploy_service_account_email" {
  value = var.enable_gcp ? module.gcp_host[0].deploy_service_account_email : null
}
