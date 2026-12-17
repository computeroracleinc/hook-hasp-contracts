output "vpc_id" {
  description = "ID of the VPC"
  value       = aws_vpc.this.id
}

output "private_worker_subnet_ids" {
  description = "IDs of the private worker subnets"
  value       = aws_subnet.private_workers[*].id
}

output "private_data_subnet_ids" {
  description = "IDs of the private data subnets for PostgreSQL and Redis"
  value       = aws_subnet.private_data[*].id
}

output "workers_security_group_id" {
  description = "Security group ID for relayer workers"
  value       = aws_security_group.workers.id
}

output "postgres_security_group_id" {
  description = "Security group ID for PostgreSQL"
  value       = aws_security_group.postgres.id
}

output "redis_security_group_id" {
  description = "Security group ID for Redis"
  value       = aws_security_group.redis.id
}
