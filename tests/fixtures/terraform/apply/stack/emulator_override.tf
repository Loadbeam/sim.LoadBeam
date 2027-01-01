# Terraform merges these into the exported stack's own blocks.

provider "aws" {
  alias                       = "us_east_1"
  region                      = "us-east-1"
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  endpoints {
    acm         = var.emulator
    autoscaling = var.emulator
    ec2         = var.emulator
    elbv2       = var.emulator
    iam         = var.emulator
    route53     = var.emulator
    sts         = var.emulator
  }
}

provider "aws" {
  alias                       = "us_west_2"
  region                      = "us-west-2"
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  endpoints {
    acm         = var.emulator
    autoscaling = var.emulator
    ec2         = var.emulator
    elbv2       = var.emulator
    iam         = var.emulator
    route53     = var.emulator
    sts         = var.emulator
  }
}

resource "aws_lb" "us_east_1" {
  subnets = [for subnet in aws_subnet.us_east_1 : subnet.id]
}

resource "aws_autoscaling_group" "us_east_1" {
  vpc_zone_identifier = [for subnet in aws_subnet.us_east_1 : subnet.id]
}

resource "aws_lb" "us_west_2" {
  subnets = [for subnet in aws_subnet.us_west_2 : subnet.id]
}

resource "aws_autoscaling_group" "us_west_2" {
  vpc_zone_identifier = [for subnet in aws_subnet.us_west_2 : subnet.id]
}
