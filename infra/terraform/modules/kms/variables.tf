variable "name_prefix" {
  description = "Prefix applied to KMS keys and aliases"
  type        = string
}

variable "relayer_workload_role_arn" {
  description = "IAM role ARN of the relayer workload identity permitted to sign"
  type        = string
}

variable "signing_key_spec" {
  description = "Asymmetric KMS key spec for executor/permit signing"
  type        = string
  default     = "ECC_SECG_P256K1"
}

variable "tags" {
  description = "Common tags applied to all resources"
  type        = map(string)
  default     = {}
}
