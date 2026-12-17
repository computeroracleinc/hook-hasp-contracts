variable "aws_region" {
  description = "AWS region for testnet infrastructure"
  type        = string
  default     = "us-east-1"
}

variable "availability_zones" {
  description = "Availability zones for testnet subnets"
  type        = list(string)
  default     = ["us-east-1a", "us-east-1b"]
}

variable "relayer_workload_role_arn" {
  description = "IAM role ARN of the testnet relayer workload"
  type        = string
}

variable "redis_auth_token" {
  description = "AUTH token for testnet Redis TLS connections"
  type        = string
  sensitive   = true
}
