variable "aws_region" {
  description = "AWS region for mainnet infrastructure"
  type        = string
  default     = "us-east-1"
}

variable "availability_zones" {
  description = "Availability zones for mainnet subnets"
  type        = list(string)
  default     = ["us-east-1a", "us-east-1b", "us-east-1c"]
}

variable "relayer_workload_role_arn" {
  description = "IAM role ARN of the mainnet relayer workload"
  type        = string
}

variable "redis_auth_token" {
  description = "AUTH token for mainnet Redis TLS connections"
  type        = string
  sensitive   = true
}
