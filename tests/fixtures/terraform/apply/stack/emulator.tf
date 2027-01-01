# Added to the exported failover stack to apply it against the AWS emulator:
# three subnets in each region, one a zone, so the state holds each subnet's
# zone. emulator_override.tf points the stack at them and at the emulator.

variable "emulator" {
  description = "The emulator's endpoint."
  type        = string
  default     = "https://127.0.0.1:9297"
}

locals {
  zones = { a = 1, b = 2, c = 3 }
}

resource "aws_subnet" "us_east_1" {
  provider          = aws.us_east_1
  for_each          = local.zones
  vpc_id            = var.us_east_1.vpc_id
  availability_zone = "us-east-1${each.key}"
  cidr_block        = "10.1.${each.value}.0/24"
}

resource "aws_subnet" "us_west_2" {
  provider          = aws.us_west_2
  for_each          = local.zones
  vpc_id            = var.us_west_2.vpc_id
  availability_zone = "us-west-2${each.key}"
  cidr_block        = "10.2.${each.value}.0/24"
}
