output "vpc_id" {
  value = module.network.vpc_id
}

output "postgres_endpoint" {
  value = module.postgres.endpoint
}

output "redis_primary_endpoint" {
  value = module.redis.primary_endpoint_address
}

output "relayer_signer_key_arn" {
  value = module.kms.relayer_signer_key_arn
}
