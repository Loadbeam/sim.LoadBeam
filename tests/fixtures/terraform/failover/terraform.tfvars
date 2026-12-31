us_east_1 = { vpc_id = "vpc-1", subnet_ids = ["subnet-a1", "subnet-b1", "subnet-c1"], ami_id = "ami-1", certificate_arn = "arn:aws:acm:us-east-1:111111111111:certificate/x" }
us_west_2 = { vpc_id = "vpc-2", subnet_ids = ["subnet-a2", "subnet-b2", "subnet-c2"], ami_id = "ami-2", certificate_arn = "arn:aws:acm:us-west-2:111111111111:certificate/y" }
domain    = { name = "app.example.com", zone_id = "Z123" }
