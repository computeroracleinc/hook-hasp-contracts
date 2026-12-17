output "data_kms_key_arn" {
  description = "ARN of the symmetric data encryption KMS key"
  value       = aws_kms_key.data.arn
}

output "relayer_signer_key_arn" {
  description = "ARN of the asymmetric relayer signing KMS key"
  value       = aws_kms_key.relayer_signer.arn
}

output "relayer_signer_key_id" {
  description = "Key ID of the asymmetric relayer signing KMS key"
  value       = aws_kms_key.relayer_signer.key_id
}
