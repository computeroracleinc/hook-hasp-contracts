locals {
  name_prefix = "hook-hasp-testnet"
  tags = {
    Project     = "hook-hasp"
    Environment = "testnet"
    ManagedBy   = "terraform"
  }
}

module "network" {
  source = "../../modules/network"

  name_prefix        = local.name_prefix
  vpc_cidr           = "10.20.0.0/16"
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
  instance_class          = "db.t4g.small"
  multi_az                = false
  backup_retention_period = 7
  deletion_protection     = false
  skip_final_snapshot     = true
  tags                    = local.tags
}

module "redis" {
  source = "../../modules/redis"

  name_prefix              = local.name_prefix
  subnet_ids               = module.network.private_data_subnet_ids
  security_group_ids       = [module.network.redis_security_group_id]
  kms_key_arn              = module.kms.data_kms_key_arn
  auth_token               = var.redis_auth_token
  node_type                = "cache.t4g.micro"
  num_cache_clusters       = 1
  snapshot_retention_limit = 3
  tags                     = local.tags
}

module "observability" {
  source = "../../modules/observability"

  name_prefix        = local.name_prefix
  kms_key_arn        = module.kms.data_kms_key_arn
  log_retention_days = 30
  tags               = local.tags
}
