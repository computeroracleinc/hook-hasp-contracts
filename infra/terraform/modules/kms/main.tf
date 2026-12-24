terraform {
  required_version = ">= 1.6.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.0"
    }
  }
}

data "aws_caller_identity" "current" {}

data "aws_iam_policy_document" "data_kms" {
  statement {
    sid    = "EnableRootAdmin"
    effect = "Allow"
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
    actions   = ["kms:*"]
    resources = ["*"]
  }
}

resource "aws_kms_key" "data" {
  description             = "Symmetric KMS key for PostgreSQL, Redis, and CloudWatch encryption"
  deletion_window_in_days = 30
  enable_key_rotation     = true
  policy                  = data.aws_iam_policy_document.data_kms.json

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-data-kms"
  })
}

resource "aws_kms_alias" "data" {
  name          = "alias/${var.name_prefix}-data"
  target_key_id = aws_kms_key.data.key_id
}

data "aws_iam_policy_document" "relayer_signing" {
  statement {
    sid    = "AllowKeyAdministrationWithoutSigning"
    effect = "Allow"
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
    actions = [
      "kms:Create*",
      "kms:Describe*",
      "kms:Enable*",
      "kms:List*",
      "kms:Put*",
      "kms:Update*",
      "kms:Revoke*",
      "kms:Disable*",
      "kms:Get*",
      "kms:Delete*",
      "kms:TagResource",
      "kms:UntagResource",
      "kms:ScheduleKeyDeletion",
      "kms:CancelKeyDeletion"
    ]
    resources = ["*"]
  }

  statement {
    sid    = "AllowRelayerWorkloadSigningOnly"
    effect = "Allow"
    principals {
      type        = "AWS"
      identifiers = [var.relayer_workload_role_arn]
    }
    actions = [
      "kms:Sign",
      "kms:GetPublicKey",
      "kms:DescribeKey"
    ]
    resources = ["*"]
  }

  statement {
    sid    = "DenyKeyExportAndDecrypt"
    effect = "Deny"
    principals {
      type        = "AWS"
      identifiers = ["*"]
    }
    actions = [
      "kms:Decrypt",
      "kms:GenerateDataKey*",
      "kms:ReEncrypt*"
    ]
    resources = ["*"]
  }
}

resource "aws_kms_key" "relayer_signer" {
  description              = "HSM-backed asymmetric signing key for Hook-Hasp relayer executor"
  key_usage                = "SIGN_VERIFY"
  customer_master_key_spec = var.signing_key_spec
  deletion_window_in_days  = 30
  policy                   = data.aws_iam_policy_document.relayer_signing.json

  tags = merge(var.tags, {
    Name = "${var.name_prefix}-relayer-signer"
  })
}

resource "aws_kms_alias" "relayer_signer" {
  name          = "alias/${var.name_prefix}-relayer-signer"
  target_key_id = aws_kms_key.relayer_signer.key_id
}
