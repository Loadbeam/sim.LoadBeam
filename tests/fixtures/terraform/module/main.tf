terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}
provider "aws" {
  region                      = "us-east-1"
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
}
module "web" {
  source    = "./modules/stack"
  us_east_1 = { vpc_id = "vpc-1", subnet_ids = ["subnet-a1", "subnet-b1"], ami_id = "ami-1", certificate_arn = "arn:aws:acm:us-east-1:111111111111:certificate/x" }
  domain    = { name = "app.example.com", zone_id = "Z123" }
}
