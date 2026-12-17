variable "name_prefix" {
  description = "Prefix applied to PostgreSQL resources"
  type        = string
}

variable "subnet_ids" {
  description = "Private subnet IDs for the DB subnet group"
  type        = list(string)
}

variable "security_group_ids" {
  description = "Security group IDs attached to the DB instance"
  type        = list(string)
}

variable "kms_key_arn" {
  description = "KMS key ARN used for storage and secret encryption"
  type        = string
}

variable "engine_version" {
  description = "PostgreSQL engine version"
  type        = string
  default     = "16.4"
}

variable "instance_class" {
  description = "RDS instance class"
  type        = string
  default     = "db.t4g.medium"
}

variable "allocated_storage" {
  description = "Initial allocated storage in GiB"
  type        = number
  default     = 50
}

variable "max_allocated_storage" {
  description = "Maximum autoscaling storage in GiB"
  type        = number
  default     = 200
}

variable "database_name" {
  description = "Initial database name"
  type        = string
  default     = "hook_hasp"
}

variable "master_username" {
  description = "Master database username"
  type        = string
  default     = "hook_admin"
}

variable "multi_az" {
  description = "Enable Multi-AZ deployment"
  type        = bool
  default     = true
}

variable "backup_retention_period" {
  description = "Automated backup retention period in days (enables PITR)"
  type        = number
  default     = 7
}

variable "deletion_protection" {
  description = "Enable deletion protection"
  type        = bool
  default     = true
}

variable "skip_final_snapshot" {
  description = "Skip final snapshot on destroy"
  type        = bool
  default     = false
}

variable "tags" {
  description = "Common tags applied to all resources"
  type        = map(string)
  default     = {}
}
