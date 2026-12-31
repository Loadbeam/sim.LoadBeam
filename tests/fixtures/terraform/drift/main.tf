# Loadbeam export: the Proposed stack, as tuned on 2026-12-31.
# Fill in the variables, then: terraform init, plan, apply.
#
# Not in this file, because AWS has no setting for it:
#   Traffic: 1,000 requests a second, 1.3 times at peak.
#   Where your customers are.
#   How clients treat DNS.
#   The recovery goal of 90 s and availability of 99.9%.
#
# Security groups, listener rules and tags are yours to add.

terraform {
  required_version = ">= 1.5"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
}

provider "aws" {
  alias  = "us_west_2"
  region = "us-west-2"
}

variable "us_east_1" {
  description = "Your network, image and certificate in us-east-1."
  type = object({
    vpc_id          = string
    subnet_ids      = list(string) # 3, one per zone: a, b, c
    ami_id          = string
    certificate_arn = string
  })
}

variable "us_west_2" {
  description = "Your network, image and certificate in us-west-2."
  type = object({
    vpc_id          = string
    subnet_ids      = list(string) # 3, one per zone: a, b, c
    ami_id          = string
    certificate_arn = string
  })
}

variable "target_port" {
  description = "The port your app listens on."
  type        = number
  default     = 80
}

variable "health_check_path" {
  description = "The page health checks ask for."
  type        = string
  default     = "/"
}

variable "domain" {
  description = "The name customers use, and its Route 53 hosted zone."
  type = object({
    name    = string
    zone_id = string
  })
}

resource "aws_lb" "us_east_1" {
  provider           = aws.us_east_1
  name               = "loadbeam-us-east-1"
  load_balancer_type = "application"
  subnets            = var.us_east_1.subnet_ids

  # loadbeam run --plan finds the stack by this tag.
  tags = {
    loadbeam = "stack"
  }
}

resource "aws_lb_target_group" "us_east_1" {
  provider                          = aws.us_east_1
  name                              = "loadbeam-us-east-1"
  port                              = var.target_port
  protocol                          = "HTTP"
  vpc_id                            = var.us_east_1.vpc_id
  target_type                       = "instance"
  load_balancing_algorithm_type     = "round_robin"
  load_balancing_cross_zone_enabled = "true"

  health_check {
    protocol            = "HTTP"
    path                = var.health_check_path
    interval            = 10
    timeout             = 5
    unhealthy_threshold = 2
    healthy_threshold   = 5
  }

  target_group_health {
    dns_failover {
      minimum_healthy_targets_count      = "1"
      minimum_healthy_targets_percentage = "off"
    }
    unhealthy_state_routing {
      minimum_healthy_targets_count      = "1"
      minimum_healthy_targets_percentage = "off"
    }
  }
}

resource "aws_lb_listener" "us_east_1" {
  provider          = aws.us_east_1
  load_balancer_arn = aws_lb.us_east_1.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.us_east_1.certificate_arn

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.us_east_1.arn
  }
}

resource "aws_launch_template" "us_east_1" {
  provider      = aws.us_east_1
  name          = "loadbeam-us-east-1"
  image_id      = var.us_east_1.ami_id
  instance_type = split(":", aws_ssm_parameter.type.arn)[2]
}

# From 4 to 8 targets in each of 3 zones.
resource "aws_autoscaling_group" "us_east_1" {
  provider                  = aws.us_east_1
  name                      = "loadbeam-us-east-1"
  vpc_zone_identifier       = var.us_east_1.subnet_ids
  min_size                  = 21
  desired_capacity          = 12
  max_size                  = 24
  health_check_type         = "EC2"
  health_check_grace_period = 300
  default_instance_warmup   = 60
  target_group_arns         = [aws_lb_target_group.us_east_1.arn]

  launch_template {
    id      = aws_launch_template.us_east_1.id
    version = "$Latest"
  }
}

resource "aws_autoscaling_policy" "us_east_1" {
  provider               = aws.us_east_1
  name                   = "loadbeam-cpu-us-east-1"
  autoscaling_group_name = aws_autoscaling_group.us_east_1.name
  policy_type            = "TargetTrackingScaling"

  target_tracking_configuration {
    predefined_metric_specification {
      predefined_metric_type = "ASGAverageCPUUtilization"
    }
    target_value = length(data.aws_region.here.region) + 40
  }
}

resource "aws_lb" "us_west_2" {
  provider           = aws.us_west_2
  name               = "loadbeam-us-west-2"
  load_balancer_type = "application"
  subnets            = var.us_west_2.subnet_ids

  # loadbeam run --plan finds the stack by this tag.
  tags = {
    loadbeam = "stack"
  }
}

resource "aws_lb_target_group" "us_west_2" {
  provider                          = aws.us_west_2
  name                              = "loadbeam-us-west-2"
  port                              = var.target_port
  protocol                          = "HTTP"
  vpc_id                            = var.us_west_2.vpc_id
  target_type                       = "instance"
  load_balancing_algorithm_type     = "round_robin"
  load_balancing_cross_zone_enabled = "true"

  health_check {
    protocol            = "HTTP"
    path                = var.health_check_path
    interval            = 30
    timeout             = 5
    unhealthy_threshold = 2
    healthy_threshold   = 5
  }

  target_group_health {
    dns_failover {
      minimum_healthy_targets_count      = "1"
      minimum_healthy_targets_percentage = "off"
    }
    unhealthy_state_routing {
      minimum_healthy_targets_count      = "1"
      minimum_healthy_targets_percentage = "off"
    }
  }
}

resource "aws_lb_listener" "us_west_2" {
  provider          = aws.us_west_2
  load_balancer_arn = aws_lb.us_west_2.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.us_west_2.certificate_arn

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.us_west_2.arn
  }
}

resource "aws_launch_template" "us_west_2" {
  provider      = aws.us_west_2
  name          = "loadbeam-us-west-2"
  image_id      = var.us_west_2.ami_id
  instance_type = "m7g.large"
}

# From 4 to 8 targets in each of 3 zones.
resource "aws_autoscaling_group" "us_west_2" {
  provider                  = aws.us_west_2
  name                      = "loadbeam-us-west-2"
  vpc_zone_identifier       = var.us_west_2.subnet_ids
  min_size                  = 12
  desired_capacity          = 12
  max_size                  = 24
  health_check_type         = "EC2"
  health_check_grace_period = 300
  default_instance_warmup   = 60
  target_group_arns         = [aws_lb_target_group.us_west_2.arn]

  launch_template {
    id      = aws_launch_template.us_west_2.id
    version = "$Latest"
  }
}

resource "aws_autoscaling_policy" "us_west_2" {
  provider               = aws.us_west_2
  name                   = "loadbeam-cpu-us-west-2"
  autoscaling_group_name = aws_autoscaling_group.us_west_2.name
  policy_type            = "TargetTrackingScaling"

  target_tracking_configuration {
    predefined_metric_specification {
      predefined_metric_type = "ASGAverageCPUUtilization"
    }
    target_value = 50
  }
}

resource "aws_route53_health_check" "us_east_1" {
  provider          = aws.us_east_1
  fqdn              = aws_lb.us_east_1.dns_name
  port              = 443
  type              = "HTTPS"
  resource_path     = var.health_check_path
  request_interval  = 30
  failure_threshold = 3
}

# A CNAME cannot be the zone's own name: use one like app.example.com.
resource "aws_route53_record" "us_east_1" {
  provider        = aws.us_east_1
  zone_id         = var.domain.zone_id
  name            = var.domain.name
  type            = "CNAME"
  ttl             = 60
  records         = [aws_lb.us_east_1.dns_name]
  set_identifier  = "us-east-1"
  health_check_id = aws_route53_health_check.us_east_1.id

  failover_routing_policy {
    type = "PRIMARY"
  }
}

resource "aws_route53_health_check" "us_west_2" {
  provider          = aws.us_west_2
  fqdn              = aws_lb.us_west_2.dns_name
  port              = 443
  type              = "HTTPS"
  resource_path     = var.health_check_path
  request_interval  = 30
  failure_threshold = 3
}

# A CNAME cannot be the zone's own name: use one like app.example.com.
resource "aws_route53_record" "us_west_2" {
  provider        = aws.us_west_2
  zone_id         = var.domain.zone_id
  name            = var.domain.name
  type            = "CNAME"
  ttl             = 60
  records         = [aws_lb.us_west_2.dns_name]
  set_identifier  = "us-west-2"
  health_check_id = aws_route53_health_check.us_west_2.id

  failover_routing_policy {
    type = "SECONDARY"
  }
}

resource "aws_ssm_parameter" "type" {
  provider = aws.us_east_1
  name     = "/web/instance-type"
  type     = "String"
  value    = "m7g.large"
}

data "aws_region" "here" {
  provider = aws.us_east_1
}
