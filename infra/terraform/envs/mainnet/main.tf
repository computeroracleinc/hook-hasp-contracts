locals {
  name_prefix = "hook-hasp-mainnet"
  tags = {
    Project     = "hook-hasp"
    Environment = "mainnet"
    ManagedBy   = "terraform"
  }
}

module "network" {
  source = "../../modules/network"

  name_prefix        = local.name_prefix
  vpc_cidr           = "10.30.0.0/16"
  availability_zones = var.availability_zones
  tags               = local.tags
}

module "kms" {
  source = "../../modules/kms"

  name_prefix               = local.name_prefix
  relayer_workload_role_arn = var.relayer_workload_role_arn
  tags                      = local.tags
}

module "postgres" {
  source = "../../modules/postgres"

  name_prefix             = local.name_prefix
  subnet_ids              = module.network.private_data_subnet_ids
  security_group_ids      = [module.network.postgres_security_group_id]
  kms_key_arn             = module.kms.data_kms_key_arn
  instance_class          = "db.r6g.large"
  multi_az                = true
  backup_retention_period = 35
  deletion_protection     = true
  skip_final_snapshot     = false
  tags                    = local.tags
}

module "redis" {
  source = "../../modules/redis"

  name_prefix              = local.name_prefix
  subnet_ids               = module.network.private_data_subnet_ids
  security_group_ids       = [module.network.redis_security_group_id]
  kms_key_arn              = module.kms.data_kms_key_arn
  auth_token               = var.redis_auth_token
  node_type                = "cache.r6g.large"
  num_cache_clusters       = 2
  snapshot_retention_limit = 14
  tags                     = local.tags
}

module "observability" {
  source = "../../modules/observability"

  name_prefix        = local.name_prefix
  kms_key_arn        = module.kms.data_kms_key_arn
  log_retention_days = 365
  tags               = local.tags
}
