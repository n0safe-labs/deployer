data "deployer_service" "api" {
  project_id = deployer_project.shop.id
  name       = "api"
}
