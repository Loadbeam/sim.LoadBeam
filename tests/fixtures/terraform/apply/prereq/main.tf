# What the exported failover stack needs before it can be applied against the
# AWS emulator, which refuses made-up IDs: a VPC with an internet gateway and
# an AMI in each region, an imported ACM certificate for each load balancer
# (the stack's certificate is imported), and the hosted zone for its records.
terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

variable "emulator" {
  description = "The emulator's endpoint."
  type        = string
  default     = "https://127.0.0.1:9297"
}

variable "certificate" {
  description = "A folder with a throwaway self-signed cert.pem and key.pem for app.example.com."
  type        = string
}

provider "aws" {
  alias                       = "us_east_1"
  region                      = "us-east-1"
  access_key                  = "test"
  secret_key                  = "test"
  skip_credentials_validation = true
  skip_requesting_account_id  = true
  skip_metadata_api_check     = true
  endpoints {
    acm     = var.emulator
    ec2     = var.emulator
    route53 = var.emulator
    sts     = var.emulator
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
    acm = var.emulator
    ec2 = var.emulator
    sts = var.emulator
  }
}

resource "aws_vpc" "us_east_1" {
  provider   = aws.us_east_1
  cidr_block = "10.1.0.0/16"
}

resource "aws_vpc" "us_west_2" {
  provider   = aws.us_west_2
  cidr_block = "10.2.0.0/16"
}

# The stack's load balancers face the internet, which needs a gateway.
resource "aws_internet_gateway" "us_east_1" {
  provider = aws.us_east_1
  vpc_id   = aws_vpc.us_east_1.id
}

resource "aws_internet_gateway" "us_west_2" {
  provider = aws.us_west_2
  vpc_id   = aws_vpc.us_west_2.id
}

# Amazon Linux 2023 for Graviton, which the stack's m7g instances need.
data "aws_ami" "us_east_1" {
  provider    = aws.us_east_1
  most_recent = true
  owners      = ["amazon"]
  filter {
    name   = "name"
    values = ["al2023-ami-2023.*-arm64"]
  }
}

# Amazon Linux 2023 for Graviton, which the stack's m7g instances need.
data "aws_ami" "us_west_2" {
  provider    = aws.us_west_2
  most_recent = true
  owners      = ["amazon"]
  filter {
    name   = "name"
    values = ["al2023-ami-2023.*-arm64"]
  }
}

resource "aws_acm_certificate" "us_east_1" {
  provider         = aws.us_east_1
  private_key      = file("${var.certificate}/key.pem")
  certificate_body = file("${var.certificate}/cert.pem")
}

resource "aws_acm_certificate" "us_west_2" {
  provider         = aws.us_west_2
  private_key      = file("${var.certificate}/key.pem")
  certificate_body = file("${var.certificate}/cert.pem")
}

resource "aws_route53_zone" "app" {
  provider = aws.us_east_1
  name     = "example.com"
}

# The stack's variables, as terraform output -json writes them.
output "us_east_1" {
  value = {
    vpc_id          = aws_vpc.us_east_1.id
    subnet_ids      = []
    ami_id          = data.aws_ami.us_east_1.id
    certificate_arn = aws_acm_certificate.us_east_1.arn
  }
}

output "us_west_2" {
  value = {
    vpc_id          = aws_vpc.us_west_2.id
    subnet_ids      = []
    ami_id          = data.aws_ami.us_west_2.id
    certificate_arn = aws_acm_certificate.us_west_2.arn
  }
}

output "domain" {
  value = { name = "app.example.com", zone_id = aws_route53_zone.app.zone_id }
}
