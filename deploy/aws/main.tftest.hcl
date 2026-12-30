# Plans everything against a pretend AWS: tofu test. It needs no account and creates nothing.
mock_provider "aws" {
  mock_data "aws_availability_zones" { defaults = { names = ["us-east-1a", "us-east-1b"] } }
  mock_data "aws_caller_identity" { defaults = { account_id = "123456789012" } }
  mock_resource "aws_lb" { defaults = { arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/pitchin/1" } }
  mock_resource "aws_lb_target_group" { defaults = { arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/pitchin/1" } }
  mock_resource "aws_iam_role" { defaults = { arn = "arn:aws:iam::123456789012:role/pitchin" } }
  mock_resource "aws_secretsmanager_secret" { defaults = { arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:pitchin" } }
  mock_resource "aws_ecs_task_definition" { defaults = { arn = "arn:aws:ecs:us-east-1:123456789012:task-definition/pitchin:1" } }
  mock_resource "aws_cloudfront_distribution" { defaults = { arn = "arn:aws:cloudfront::123456789012:distribution/TEST" } }
  mock_resource "aws_s3_bucket" { defaults = { arn = "arn:aws:s3:::pitchin" } }
}
mock_provider "http" {
  mock_data "http" { defaults = { response_body = "certificate" } }
}
variables { image_tag = "test" }
run "without_a_domain" {
  command = plan
  assert {
    condition     = aws_db_instance.main.storage_encrypted && !aws_db_instance.main.publicly_accessible && aws_db_instance.main.deletion_protection
    error_message = "The database must be private, encrypted and hard to delete."
  }
  assert {
    condition     = aws_lb.app.internal
    error_message = "Only CloudFront may reach the load balancer."
  }
}
run "with_a_domain_and_email" {
  command = plan
  variables {
    domain          = "pitchin.example.com"
    certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/test"
    mail            = { host = "smtp.example.com", port = 587, from = "Pitch In <hello@example.com>", secret_arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:mail" }
  }
}
run "email_needs_a_domain" {
  command = plan
  variables { mail = { host = "smtp.example.com", port = 587, from = "a@example.com", secret_arn = "arn:aws:secretsmanager:us-east-1:123456789012:secret:mail" } }
  expect_failures = [var.mail]
}
run "a_domain_needs_a_certificate" {
  command = plan
  variables { domain = "pitchin.example.com" }
  expect_failures = [aws_cloudfront_distribution.main]
}
