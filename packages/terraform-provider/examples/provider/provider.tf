terraform {
  required_providers {
    deployer = {
      source = "deployer/deployer"
    }
  }
}

variable "deployer_token" {
  type      = string
  sensitive = true
}

provider "deployer" {
  endpoint        = "https://deployer.example.com"
  token           = var.deployer_token
  request_timeout = "30s"
}
