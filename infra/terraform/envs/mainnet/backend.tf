terraform {
  required_version = ">= 1.6.0"

  backend "s3" {
    bucket         = "hook-hasp-terraform-state-mainnet"
    key            = "envs/mainnet/terraform.tfstate"
    region         = "us-east-1"
    dynamodb_table = "hook-hasp-terraform-locks-mainnet"
    encrypt        = true
  }

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
}
