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
    interval            = 30
    timeout             = 5
    unhealthy_threshold = 2
    healthy_threshold   = 5
  }

  target_group_health {
    # No DNS failover threshold: AWS says to set none behind Global Accelerator.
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
  instance_type = "m7g.large"
}

# From 4 to 8 targets in each of 3 zones.
resource "aws_autoscaling_group" "us_east_1" {
  provider                  = aws.us_east_1
  name                      = "loadbeam-us-east-1"
  vpc_zone_identifier       = var.us_east_1.subnet_ids
  min_size                  = 12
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
    target_value = 50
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
    # No DNS failover threshold: AWS says to set none behind Global Accelerator.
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

resource "aws_globalaccelerator_accelerator" "proposed" {
  provider        = aws.us_west_2
  name            = "loadbeam-proposed"
  ip_address_type = "IPV4"
  enabled         = true

  # loadbeam run --plan finds the stack by this tag.
  tags = {
    loadbeam = "stack"
  }
}

resource "aws_globalaccelerator_listener" "https" {
  provider        = aws.us_west_2
  accelerator_arn = aws_globalaccelerator_accelerator.proposed.arn
  protocol        = "TCP"

  port_range {
    from_port = 443
    to_port   = 443
  }
}

resource "aws_globalaccelerator_endpoint_group" "us_east_1" {
  provider                = aws.us_west_2
  listener_arn            = aws_globalaccelerator_listener.https.arn
  endpoint_group_region   = "us-east-1"
  traffic_dial_percentage = 100

  endpoint_configuration {
    endpoint_id = aws_lb.us_east_1.arn
    weight      = 128
  }
}

resource "aws_globalaccelerator_endpoint_group" "us_west_2" {
  provider                = aws.us_west_2
  listener_arn            = aws_globalaccelerator_listener.https.arn
  endpoint_group_region   = "us-west-2"
  traffic_dial_percentage = 100

  endpoint_configuration {
    endpoint_id = aws_lb.us_west_2.arn
    weight      = 128
  }
}

output "accelerator_dns_name" {
  description = "Point your domain here, with a CNAME or your DNS provider's alias."
  value       = aws_globalaccelerator_accelerator.proposed.dns_name
}
