resource "deployer_service" "api" {
  project_id        = deployer_project.shop.id
  name              = "api"
  source            = "git"
  repository_url    = "https://github.com/acme/api.git"
  branch            = "main"
  dockerfile_path   = "Dockerfile"
  port              = 8080
  health_check_path = "/health"
  replicas          = 2
}
