data "deployer_services" "api" {
  project_id = deployer_project.shop.id
  name       = "api"
}
