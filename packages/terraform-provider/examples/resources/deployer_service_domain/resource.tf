resource "deployer_service_domain" "api" {
  service_id        = deployer_service.api.id
  project_domain_id = deployer_project_domain.root.id
  subdomain         = "api"
  base_path         = "/v1"
  is_primary        = true
}
