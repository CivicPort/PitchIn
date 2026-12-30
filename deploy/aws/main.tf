# Pitch In on AWS: CloudFront in front, web pages on S3, the app and worker on ECS Fargate, and Postgres on RDS.
# Everything AWS-specific is in this folder. The containers are the same ones that run on a Mac or a single server.
# Use it through deploy.sh, and read docs/HOSTING.md first. It costs money from the first apply.
terraform {
  required_version = ">= 1.11" # keeps the database password out of the state file
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    http   = { source = "hashicorp/http", version = "~> 3.4" }
    random = { source = "hashicorp/random", version = "~> 3.7" }
  }
}

variable "region" { default = "us-east-1" }
variable "name" { default = "pitchin" }
variable "image_tag" { description = "Set by deploy.sh" }
variable "domain" {
  description = "The address people open, such as pitchin.example.com. Empty uses the one CloudFront gives out."
  default     = ""
}
variable "certificate_arn" {
  description = "A certificate for that domain from ACM. CloudFront only takes one from us-east-1."
  default     = ""
}
variable "app_copies" { default = 2 }
variable "database_size" { default = "db.t4g.micro" }
variable "mail" {
  description = "Email server settings, without the password. Empty turns email off."
  type        = object({ host = string, port = number, from = string, secret_arn = string })
  default     = null # the secret holds {"user": "...", "pass": "..."}, and is made by hand so it is never in these files
  validation {
    condition     = var.mail == null || var.domain != ""
    error_message = "Email links need a domain."
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { app = var.name } }
}
data "aws_availability_zones" "here" { state = "available" }
data "aws_caller_identity" "me" {}

# --- network. No NAT gateway, which would cost more than the app: the containers have public addresses for outgoing
# traffic, and their firewall lets nothing in except the load balancer. The load balancer and database are private.
resource "aws_vpc" "main" {
  cidr_block           = "10.40.0.0/16"
  enable_dns_hostnames = true
  tags                 = { Name = var.name }
}
resource "aws_internet_gateway" "main" { vpc_id = aws_vpc.main.id }
resource "aws_subnet" "open" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(aws_vpc.main.cidr_block, 8, count.index)
  availability_zone = data.aws_availability_zones.here.names[count.index]
  tags              = { Name = "${var.name}-open-${count.index}" }
}
resource "aws_subnet" "private" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = cidrsubnet(aws_vpc.main.cidr_block, 8, count.index + 10)
  availability_zone = data.aws_availability_zones.here.names[count.index]
  tags              = { Name = "${var.name}-private-${count.index}" }
}
resource "aws_route_table" "open" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}
resource "aws_route_table_association" "open" {
  count          = 2
  subnet_id      = aws_subnet.open[count.index].id
  route_table_id = aws_route_table.open.id
}

data "aws_ec2_managed_prefix_list" "cloudfront" { name = "com.amazonaws.global.cloudfront.origin-facing" }
resource "aws_security_group" "balancer" {
  name        = "${var.name}-balancer"
  description = "Only CloudFront reaches the load balancer"
  vpc_id      = aws_vpc.main.id
}
resource "aws_vpc_security_group_ingress_rule" "balancer" {
  security_group_id = aws_security_group.balancer.id
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
}
resource "aws_vpc_security_group_egress_rule" "balancer" {
  security_group_id            = aws_security_group.balancer.id
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 3000
}
resource "aws_security_group" "app" {
  name        = "${var.name}-app"
  description = "Only the load balancer reaches the app, and nothing reaches the worker"
  vpc_id      = aws_vpc.main.id
}
resource "aws_vpc_security_group_ingress_rule" "app" {
  security_group_id            = aws_security_group.app.id
  referenced_security_group_id = aws_security_group.balancer.id
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 3000
}
resource "aws_vpc_security_group_egress_rule" "app" {
  security_group_id = aws_security_group.app.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}
resource "aws_security_group" "database" {
  name        = "${var.name}-database"
  description = "Only the app and worker reach the database"
  vpc_id      = aws_vpc.main.id
}
resource "aws_vpc_security_group_ingress_rule" "database" {
  security_group_id            = aws_security_group.database.id
  referenced_security_group_id = aws_security_group.app.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

# --- database
ephemeral "random_password" "database" {
  length  = 40
  special = false
}
locals { password_version = 1 } # raise it by one to change the password, then run deploy.sh
data "http" "database_ca" { url = "https://truststore.pki.rds.amazonaws.com/${var.region}/${var.region}-bundle.pem" }
resource "aws_db_subnet_group" "main" {
  name       = var.name
  subnet_ids = aws_subnet.private[*].id
}
resource "aws_db_parameter_group" "main" {
  name   = "${var.name}-17"
  family = "postgres17"
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
}
resource "aws_db_instance" "main" {
  identifier                 = var.name
  engine                     = "postgres"
  engine_version             = "17"
  instance_class             = var.database_size
  allocated_storage          = 20
  max_allocated_storage      = 100
  storage_type               = "gp3"
  storage_encrypted          = true
  db_name                    = "pitchin"
  username                   = "pitchin"
  password_wo                = ephemeral.random_password.database.result
  password_wo_version        = local.password_version
  db_subnet_group_name       = aws_db_subnet_group.main.name
  parameter_group_name       = aws_db_parameter_group.main.name
  vpc_security_group_ids     = [aws_security_group.database.id]
  publicly_accessible        = false
  backup_retention_period    = 14 # can go back to any minute of the last two weeks
  auto_minor_version_upgrade = true
  copy_tags_to_snapshot      = true
  deletion_protection        = true
  skip_final_snapshot        = false
  final_snapshot_identifier  = "${var.name}-final"
}
resource "aws_secretsmanager_secret" "database" { name = "${var.name}/database-url" }
resource "aws_secretsmanager_secret_version" "database" {
  secret_id                = aws_secretsmanager_secret.database.id
  secret_string_wo         = "postgres://pitchin:${ephemeral.random_password.database.result}@${aws_db_instance.main.endpoint}/pitchin"
  secret_string_wo_version = local.password_version
}

# --- the app and worker
resource "aws_ecr_repository" "app" {
  name                 = var.name
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
}
resource "aws_ecr_lifecycle_policy" "app" {
  repository = aws_ecr_repository.app.name
  policy = jsonencode({ rules = [{
    rulePriority = 1, description = "Keep the last 20 versions", action = { type = "expire" },
    selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 20 }
  }] })
}
resource "aws_cloudwatch_log_group" "main" {
  name              = "/ecs/${var.name}"
  retention_in_days = 30
}
resource "aws_iam_role" "start" { # lets ECS fetch the image and passwords. The app itself gets no AWS rights at all.
  name = "${var.name}-start"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow", Action = "sts:AssumeRole", Principal = { Service = "ecs-tasks.amazonaws.com" },
    Condition = { StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.me.account_id } }
  }] })
}
resource "aws_iam_role_policy_attachment" "start" {
  role       = aws_iam_role.start.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role_policy" "secrets" {
  name = "secrets"
  role = aws_iam_role.start.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect   = "Allow", Action = "secretsmanager:GetSecretValue",
    Resource = concat([aws_secretsmanager_secret.database.arn], var.mail == null ? [] : [var.mail.secret_arn])
  }] })
}

locals {
  address = var.domain != "" ? "https://${var.domain}" : ""
  container = {
    image     = "${aws_ecr_repository.app.repository_url}:${var.image_tag}"
    essential = true
    environment = [for k, v in merge(
      {
        FAMILIES       = "many"
        SECURE_COOKIES = "true"
        PROXIES        = "2" # CloudFront and the load balancer
        POOL_SIZE      = "8" # an update runs old and new side by side, and the smallest database takes about 100 connections
        DATABASE_CA    = data.http.database_ca.response_body
      },
      var.mail == null ? {} : {
        SMTP_HOST = var.mail.host, SMTP_PORT = tostring(var.mail.port), MAIL_FROM = var.mail.from, PUBLIC_URL = local.address
      }
    ) : { name = k, value = v }]
    secrets = concat(
      [{ name = "DATABASE_URL", valueFrom = aws_secretsmanager_secret.database.arn }],
      var.mail == null ? [] : [
        { name = "SMTP_USER", valueFrom = "${var.mail.secret_arn}:user::" },
        { name = "SMTP_PASS", valueFrom = "${var.mail.secret_arn}:pass::" },
      ]
    )
    logConfiguration = {
      logDriver = "awslogs"
      options   = { awslogs-group = aws_cloudwatch_log_group.main.name, awslogs-region = var.region, awslogs-stream-prefix = "pitchin" }
    }
  }
  migrate = merge(local.container, { name = "migrate", essential = false, command = ["node", "src/migrate.ts"] })
  parts = {
    app = merge(local.container, {
      name         = "app"
      portMappings = [{ containerPort = 3000 }]
      dependsOn    = [{ containerName = "migrate", condition = "SUCCESS" }] # the database is up to date first
    })
    worker = merge(local.container, {
      name      = "worker"
      command   = ["node", "src/worker.ts"]
      dependsOn = [{ containerName = "migrate", condition = "SUCCESS" }]
      healthCheck = { # the worker writes this file every second while it can reach the database
        command     = ["CMD-SHELL", "test $(( $(date +%s) - $(stat -c %Y /tmp/pitchin-worker) )) -lt 60"]
        interval    = 20
        retries     = 3
        startPeriod = 60
      }
    })
  }
}
resource "aws_ecs_cluster" "main" { name = var.name }
resource "aws_ecs_task_definition" "part" {
  for_each                 = local.parts
  family                   = "${var.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.start.arn
  container_definitions    = jsonencode([local.migrate, each.value])
  runtime_platform {
    cpu_architecture        = "ARM64" # cheaper, and what an Apple silicon Mac builds
    operating_system_family = "LINUX"
  }
}
resource "aws_ecs_service" "part" {
  for_each                          = local.parts
  name                              = each.key
  cluster                           = aws_ecs_cluster.main.id
  task_definition                   = aws_ecs_task_definition.part[each.key].arn
  desired_count                     = each.key == "app" ? var.app_copies : 1
  launch_type                       = "FARGATE"
  wait_for_steady_state             = true
  health_check_grace_period_seconds = each.key == "app" ? 120 : null
  deployment_circuit_breaker { # goes back to the version before if the new one does not start
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets          = aws_subnet.open[*].id
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = true
  }
  dynamic "load_balancer" {
    for_each = each.key == "app" ? [1] : []
    content {
      target_group_arn = aws_lb_target_group.app.arn
      container_name   = "app"
      container_port   = 3000
    }
  }
  depends_on = [aws_lb_listener.app, aws_iam_role_policy.secrets, aws_iam_role_policy_attachment.start, aws_secretsmanager_secret_version.database]
}

resource "aws_lb" "app" {
  name                       = var.name
  internal                   = true
  load_balancer_type         = "application"
  subnets                    = aws_subnet.private[*].id
  security_groups            = [aws_security_group.balancer.id]
  drop_invalid_header_fields = true
}
resource "aws_lb_target_group" "app" {
  name                 = var.name
  port                 = 3000
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = aws_vpc.main.id
  deregistration_delay = 15
  health_check {
    path                = "/readyz"
    interval            = 10
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}
resource "aws_lb_listener" "app" {
  load_balancer_arn = aws_lb.app.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.app.arn
  }
}

# --- web pages. Files of older versions stay, so a page opened before an update still finds the ones it needs.
resource "aws_s3_bucket" "web" { bucket = "${var.name}-web-${data.aws_caller_identity.me.account_id}" }
resource "aws_s3_bucket_public_access_block" "web" {
  bucket                  = aws_s3_bucket.web.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_policy" "web" {
  bucket     = aws_s3_bucket.web.id
  depends_on = [aws_s3_bucket_public_access_block.web]
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow", Principal = { Service = "cloudfront.amazonaws.com" }, Action = "s3:GetObject",
    Resource  = "${aws_s3_bucket.web.arn}/*",
    Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.main.arn } }
  }] })
}

resource "aws_cloudfront_origin_access_control" "web" {
  name                              = var.name
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}
resource "aws_cloudfront_vpc_origin" "app" {
  vpc_origin_endpoint_config {
    name                   = var.name
    arn                    = aws_lb.app.arn
    http_port              = 80
    https_port             = 443
    origin_protocol_policy = "http-only" # inside AWS, from CloudFront to a load balancer with no public address
    origin_ssl_protocols {
      items    = ["TLSv1.2"]
      quantity = 1
    }
  }
  depends_on = [aws_internet_gateway.main]
}
data "aws_cloudfront_cache_policy" "files" { name = "Managed-CachingOptimized" }
data "aws_cloudfront_cache_policy" "never" { name = "Managed-CachingDisabled" }
data "aws_cloudfront_origin_request_policy" "all" { name = "Managed-AllViewer" }
resource "aws_cloudfront_response_headers_policy" "web" { # the same ones src/server.ts sends
  name = var.name
  security_headers_config {
    content_type_options { override = true }
    frame_options {
      frame_option = "DENY"
      override     = true
    }
    referrer_policy {
      referrer_policy = "same-origin"
      override        = true
    }
    strict_transport_security {
      access_control_max_age_sec = 31536000
      override                   = true
    }
    content_security_policy {
      content_security_policy = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'"
      override                = true
    }
  }
}
resource "aws_cloudfront_distribution" "main" {
  enabled             = true
  is_ipv6_enabled     = true
  http_version        = "http2and3"
  price_class         = "PriceClass_100"
  default_root_object = "index.html"
  aliases             = var.domain != "" ? [var.domain] : []
  origin {
    origin_id                = "web"
    domain_name              = aws_s3_bucket.web.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }
  origin {
    origin_id   = "app"
    domain_name = aws_lb.app.dns_name
    vpc_origin_config {
      vpc_origin_id            = aws_cloudfront_vpc_origin.app.id
      origin_read_timeout      = 60 # open pages hear something every 20 seconds
      origin_keepalive_timeout = 60
    }
  }
  default_cache_behavior {
    target_origin_id           = "web"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.files.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.web.id
  }
  dynamic "ordered_cache_behavior" {
    for_each = ["/api/*", "/platform"]
    content {
      path_pattern               = ordered_cache_behavior.value
      target_origin_id           = "app"
      viewer_protocol_policy     = "https-only"
      allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods             = ["GET", "HEAD"]
      cache_policy_id            = data.aws_cloudfront_cache_policy.never.id
      origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all.id
      response_headers_policy_id = aws_cloudfront_response_headers_policy.web.id
    }
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate {
    cloudfront_default_certificate = var.domain == ""
    acm_certificate_arn            = var.domain != "" ? var.certificate_arn : null
    ssl_support_method             = var.domain != "" ? "sni-only" : null
    minimum_protocol_version       = var.domain != "" ? "TLSv1.2_2021" : null
  }
  lifecycle {
    precondition {
      condition     = (var.domain == "") == (var.certificate_arn == "")
      error_message = "Set domain and certificate_arn together."
    }
  }
}

output "address" { value = var.domain != "" ? local.address : "https://${aws_cloudfront_distribution.main.domain_name}" }
output "cloudfront" { value = aws_cloudfront_distribution.main.domain_name }
output "distribution" { value = aws_cloudfront_distribution.main.id }
output "image" { value = aws_ecr_repository.app.repository_url }
output "bucket" { value = aws_s3_bucket.web.bucket }
output "region" { value = var.region }
output "cluster" { value = aws_ecs_cluster.main.name }
output "subnets" { value = join(",", aws_subnet.open[*].id) }
output "firewall" { value = aws_security_group.app.id }

# --- bringing data in from another server, see "import" in deploy.sh
resource "aws_s3_bucket" "import" {
  bucket        = "${var.name}-import-${data.aws_caller_identity.me.account_id}"
  force_destroy = true # only ever holds a copy, for a day at most
}
resource "aws_s3_bucket_public_access_block" "import" {
  bucket                  = aws_s3_bucket.import.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_lifecycle_configuration" "import" {
  bucket = aws_s3_bucket.import.id
  rule {
    id     = "one-day"
    status = "Enabled"
    filter {}
    expiration { days = 1 }
  }
}
resource "aws_ecs_task_definition" "import" {
  family                   = "${var.name}-import"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.start.arn
  runtime_platform {
    cpu_architecture        = "ARM64"
    operating_system_family = "LINUX"
  }
  container_definitions = jsonencode([{
    name             = "import"
    image            = "public.ecr.aws/docker/library/postgres:17-alpine"
    essential        = true
    command          = ["sh", "-c", file("${path.module}/import.sh")]
    environment      = [{ name = "DATABASE_CA", value = data.http.database_ca.response_body }]
    secrets          = [{ name = "DATABASE_URL", valueFrom = aws_secretsmanager_secret.database.arn }]
    logConfiguration = local.container.logConfiguration
  }])
}
output "import_bucket" { value = aws_s3_bucket.import.bucket }
output "name" { value = var.name }
