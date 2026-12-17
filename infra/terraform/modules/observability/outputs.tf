output "relayer_log_group_name" {
  description = "CloudWatch log group name for relayer logs"
  value       = aws_cloudwatch_log_group.relayer.name
}
