//! Wallet-constrained secp256k1 signature verifier with EIP-191 and EIP-712
//! message wrapping.
//!
//! The sibling crate `secp256k1-verifier` verifies signatures over the raw
//! 32-byte Soroban auth payload hash. That is the correct curve-level
//! convention, but browser EVM wallets — MetaMask, Rabby, Rainbow — will not
//! produce one: their signing surfaces only expose `personal_sign` (which
//! force-wraps the input with the EIP-191 prefix) and `signTypedData_v4`
//! (which force-wraps the input in an EIP-712 typed-data structure). A raw
//! digest passed to those APIs is hashed inside the wallet with that wallet's
//! wrapper, so the signature never matches the raw-digest verifier. This crate
//! reconstructs those two wrapper hashes on-chain so a secp256k1 keypair
//! controlled by an EVM wallet can own a Latch smart account without any
//! client-side bypass of the wallet's phishing protections.
//!
//! Two signature envelope modes are supported:
//!
//! - `MODE_EIP191`: the signed message is
//!   `keccak256(b"\x19Ethereum Signed Message:\n32" || digest)`, exactly what
//!   every EVM wallet computes for `personal_sign` over a 32-byte payload.
//! - `MODE_EIP712`: the signed message is the EIP-712 digest
//!   `keccak256(0x1901 || domain_separator || struct_hash)` for the typed-data
//!   struct `LatchAuthorization(uint256 digest)`, where the domain separator
//!   binds the name `HookHaspSmartAccount`, version `1`, and the salt
//!   `sha256(network_passphrase)` — the Soroban network id. This binds every
//!   signature to the network the authorization is valid on, so a signature
//!   captured on testnet cannot be replayed against mainnet (and vice versa)
//!   even before the Soroban host's own replay protection runs.
//!
//! The verifier is otherwise a stateless singleton contract: no constructor,
//! storage, admin, or upgrade entrypoint, identical in shape to the other
//! verifier crates in this repo. Verification is recover-and-compare, the
//! only secp256k1 mechanism the Soroban host exposes and the same mechanism
//! Ethereum's `ecrecover` precompile uses. The host's safe crypto API is
//! sufficient (`keccak256`, `secp256k1_recover`); no `hazmat` feature is
//! required. Recovery IDs may arrive either as the raw ECDSA `0`/`1` or as
//! the Ethereum-style `27`/`28` `v` value; both are normalized before
//! recovery. High-S malleable signatures are rejected with a dedicated error
//! before recovery is attempted.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, panic_with_error, Bytes, BytesN, Env, Vec,
};
use stellar_accounts::verifiers::Verifier;

/// Envelope mode byte selecting the EIP-191 (`personal_sign`) message
/// wrapper.
pub const MODE_EIP191: u8 = 0x01;
/// Envelope mode byte selecting the EIP-712 (`signTypedData`) message
/// wrapper.
pub const MODE_EIP712: u8 = 0x02;

/// Required length of `sig_data`: mode byte + `r[32]` + `s[32]` + `v[1]`.
pub const ENVELOPE_LEN: usize = 66;

/// Half of the secp256k1 group order, big-endian. The low-S bound: any `s`
/// lexicographically greater than this constant is a malleable high-S
/// signature and is rejected.
///
/// Byte layout: `0x7F`, fifteen `0xFF` bytes, then the sixteen trailing
/// bytes `5D 57 6E 73 57 A4 50 1D DF E9 2F 46 68 1B 20 A0` — exactly 32
/// bytes.
pub const HALF_ORDER_BE: [u8; 32] = [
    0x7F,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0x5D, 0x57, 0x6E, 0x73,
    0x57, 0xA4, 0x50, 0x1D,
    0xDF, 0xE9, 0x2F, 0x46,
    0x68, 0x1B, 0x20, 0xA0,
];

/// EIP-191 `personal_sign` prefix for a 32-byte binary payload.
///
/// 28 bytes total: the 26-byte prefix `b"\x19Ethereum Signed Message:\n"`
/// (0x19 + the 24-byte label `Ethereum Signed Message:` + newline) followed
/// by the 2-byte decimal length `32`.
pub const EIP191_PREFIX: &[u8] = b"\x19Ethereum Signed Message:\n32";

/// EIP-712 domain separator name for the Latch authorization typed data.
pub const EIP712_DOMAIN_NAME: &[u8] = b"HookHaspSmartAccount";
/// EIP-712 domain separator version for the Latch authorization typed data.
pub const EIP712_DOMAIN_VERSION: &[u8] = b"1";
/// EIP-712 hashing header: the `0x1901` bytes that prefix every
/// `domain_separator || struct_hash` pair.
pub const EIP712_HEADER: &[u8] = &[0x19, 0x01];
/// EIP-712 type string for the authorization typed data. The single field is
/// the raw 32-byte Soroban auth payload hash carried as a `uint256`.
pub const EIP712_TYPEHASH_INPUT: &[u8] = b"LatchAuthorization(uint256 digest)";

/// Input and authorization errors detected by the verifier.
///
/// Error numbering starts at 1 because this verifier is independently
/// deployed.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Secp256k1Eip712VerifierError {
    /// The Latch authorization payload hash is not exactly 32 bytes.
    InvalidHashLength = 1,
    /// `key_data` is neither the 65-byte SEC1 pubkey form nor the 20-byte
    /// Ethereum address form.
    InvalidKeyLength = 2,
    /// The public key does not use the required uncompressed SEC1 prefix.
    InvalidKeyEncoding = 3,
    /// `sig_data` is not the 66-byte versioned signature envelope.
    InvalidSigLength = 4,
    /// The envelope's mode byte selects neither EIP-191 nor EIP-712
    /// wrapping.
    InvalidSignatureMode = 5,
    /// The envelope's `v` byte is neither a raw recovery ID (`0`/`1`) nor an
    /// Ethereum-style `v` (`27`/`28`).
    InvalidRecoveryId = 6,
    /// The signature's `s` value exceeds the secp256k1 half-order and is
    /// therefore malleable.
    HighSMalleableSignature = 7,
    /// Signature recovery succeeded but yielded a signer other than the
    /// registered key.
    KeyMismatch = 8,
}

/// Deployable singleton for wallet-constrained secp256k1 signature
/// verification.
///
/// The contract has no constructor, storage, admin, or upgrade entrypoint.
#[contract]
pub struct Secp256k1Eip712Verifier;

#[contractimpl]
impl Verifier for Secp256k1Eip712Verifier {
    type KeyData = Bytes;
    type SigData = Bytes;

    /// Recovers the signer of a wallet-wrapped secp256k1 signature and
    /// compares it with the registered key.
    ///
    /// `hash` is the raw 32-byte Soroban auth payload hash. `sig_data` is the
    /// 66-byte envelope `mode[1] || r[32] || s[32] || v[1]`, where `mode` is
    /// [`MODE_EIP191`] or [`MODE_EIP712`] and `v` is either the raw recovery
    /// ID `0`/`1` or the Ethereum-style `27`/`28` — both spellings are
    /// normalized to the recovery ID before use. `key_data` is either a
    /// 65-byte uncompressed SEC1 point (`0x04 || X || Y`) or the 20-byte
    /// Ethereum address form `keccak256(pubkey_without_prefix)[12..32]`.
    ///
    /// The contract rebuilds the exact message the wallet hashed — the EIP-191
    /// prefix construction or the EIP-712 `0x1901 || domain_separator ||
    /// struct_hash` construction — using the raw `hash` as the payload, then
    /// recovers the signer with the Soroban host's `secp256k1_recover`. The
    /// EIP-712 domain salt is the Soroban network id, so a signature is bound
    /// to the network its authorization was issued on.
    ///
    /// Recovery-and-compare is real verification: an attacker without the
    /// private key for `key_data` cannot produce an envelope that recovers to
    /// that key without solving the secp256k1 discrete log problem. The
    /// recoverable `(r, s)` pair alone under-determines the signer, which is
    /// why the envelope also carries `v`.
    ///
    /// # Errors
    ///
    /// - [`Secp256k1Eip712VerifierError::InvalidHashLength`] - `hash` is not
    ///   32 bytes.
    /// - [`Secp256k1Eip712VerifierError::InvalidSigLength`] - `sig_data` is
    ///   not 66 bytes.
    /// - [`Secp256k1Eip712VerifierError::InvalidSignatureMode`] - the
    ///   envelope's mode byte is neither [`MODE_EIP191`] nor [`MODE_EIP712`].
    /// - [`Secp256k1Eip712VerifierError::InvalidRecoveryId`] - the `v` byte
    ///   is not in `{0, 1, 27, 28}`.
    /// - [`Secp256k1Eip712VerifierError::HighSMalleableSignature`] - the `s`
    ///   value exceeds [`HALF_ORDER_BE`]; the check runs before recovery.
    /// - [`Secp256k1Eip712VerifierError::InvalidKeyEncoding`] - `key_data` is
    ///   65 bytes but does not start with the uncompressed SEC1 prefix
    ///   `0x04`.
    /// - [`Secp256k1Eip712VerifierError::InvalidKeyLength`] - `key_data` is
    ///   neither 65 nor 20 bytes.
    /// - [`Secp256k1Eip712VerifierError::KeyMismatch`] - recovery succeeds
    ///   but yields a signer other than the registered key, including
    ///   address-form keys whose derived address differs.
    /// - Native `Error(Crypto, InvalidInput)` - public key recovery fails at
    ///   the host level (invalid `r`/`s` scalars or an unlifted `r` point).
    fn verify(e: &Env, hash: Bytes, key_data: Bytes, sig_data: Bytes) -> bool {
        if hash.len() != 32 {
            panic_with_error!(e, Secp256k1Eip712VerifierError::InvalidHashLength);
        }
        if sig_data.len() != ENVELOPE_LEN as u32 {
            panic_with_error!(e, Secp256k1Eip712VerifierError::InvalidSigLength);
        }

        let mode = sig_data.get(0).unwrap_or(0);
        if mode != MODE_EIP191 && mode != MODE_EIP712 {
            panic_with_error!(e, Secp256k1Eip712VerifierError::InvalidSignatureMode);
        }

        let r = read_fixed::<32>(&sig_data, 1);
        let s = read_fixed::<32>(&sig_data, 33);
        let v = sig_data.get(65).unwrap_or(0);

        let recovery_id = normalize_recovery_id(e, v);

        if exceeds_half_order(&s) {
            panic_with_error!(e, Secp256k1Eip712VerifierError::HighSMalleableSignature);
        }

        let hash_n = match BytesN::<32>::try_from(hash) {
            Ok(hash_n) => hash_n,
            Err(_) => panic_with_error!(e, Secp256k1Eip712VerifierError::InvalidHashLength),
        };

        let message_hash = match mode {
            MODE_EIP712 => eip712_message_hash(e, &hash_n),
            _ => eip191_message_hash(e, &hash_n),
        };

        let mut compact_signature = [0_u8; 64];
        compact_signature[..32].copy_from_slice(&r);
        compact_signature[32..].copy_from_slice(&s);
        let signature = BytesN::from_array(e, &compact_signature);

        let recovered = e.crypto().secp256k1_recover(&message_hash, &signature, recovery_id);

        let key_len = key_data.len();
        if key_len == 65 {
            if key_data.get(0) != Some(0x04) {
                panic_with_error!(e, Secp256k1Eip712VerifierError::InvalidKeyEncoding);
            }
            let key_n = match BytesN::<65>::try_from(key_data.clone()) {
                Ok(key_n) => key_n,
                Err(_) => panic_with_error!(e, Secp256k1Eip712VerifierError::InvalidKeyLength),
            };
            if recovered != key_n {
                panic_with_error!(e, Secp256k1Eip712VerifierError::KeyMismatch);
            }
        } else if key_len == 20 {
            let derived = ethereum_address(e, &recovered);
            let registered = read_fixed::<20>(&key_data, 0);
            if derived[..] != registered[..] {
                panic_with_error!(e, Secp256k1Eip712VerifierError::KeyMismatch);
            }
        } else {
            panic_with_error!(e, Secp256k1Eip712VerifierError::InvalidKeyLength);
        }

        true
    }

    /// Returns the canonical representation of a registered key unchanged.
    ///
    /// The 65-byte SEC1 pubkey form and the 20-byte Ethereum address form are
    /// intentionally left as distinct canonical outputs. Each form uniquely
    /// identifies the same signer within itself, so duplicate detection works
    /// inside each form, but a pubkey-form registration and an address-form
    /// registration of the same signer remain two distinct registrations at
    /// the account layer. Collapsing the address form into the pubkey form is
    /// impossible on-chain — the address is a hash of the pubkey — and
    /// collapsing the pubkey form into the address form would throw away key
    /// material the account layer may want for cross-verifier comparisons, so
    /// neither direction is taken. Clients that want a single registration
    /// per signer should consistently register one form.
    ///
    /// # Errors
    ///
    /// - [`Secp256k1Eip712VerifierError::InvalidKeyEncoding`] - `key_data` is
    ///   65 bytes but does not start with the uncompressed SEC1 prefix
    ///   `0x04`.
    /// - [`Secp256k1Eip712VerifierError::InvalidKeyLength`] - `key_data` is
    ///   neither 65 nor 20 bytes.
    fn canonicalize_key(e: &Env, key_data: Bytes) -> Bytes {
        let key_len = key_data.len();
        if key_len == 65 {
            if key_data.get(0) != Some(0x04) {
                panic_with_error!(e, Secp256k1Eip712VerifierError::InvalidKeyEncoding);
            }
            key_data
        } else if key_len == 20 {
            key_data
        } else {
            panic_with_error!(e, Secp256k1Eip712VerifierError::InvalidKeyLength);
        }
    }

    /// Canonicalizes every key while preserving input order.
    ///
    /// # Errors
    ///
    /// Panics with any error [`canonicalize_key`](Self::canonicalize_key)
    /// panics with for its members.
    fn batch_canonicalize_key(e: &Env, key_data: Vec<Bytes>) -> Vec<Bytes> {
        Vec::from_iter(e, key_data.iter().map(|key| Self::canonicalize_key(e, key.clone())))
    }
}

/// Copies `N` bytes out of `bytes` starting at `offset`, substituting zero for
/// any index past the end of `bytes`.
fn read_fixed<const N: usize>(bytes: &Bytes, offset: u32) -> [u8; N] {
    let mut out = [0_u8; N];
    for (index, slot) in out.iter_mut().enumerate() {
        *slot = bytes.get(offset + index as u32).unwrap_or(0);
    }
    out
}

/// Maps a raw (`0`/`1`) or Ethereum-style (`27`/`28`) recovery byte to the
/// recovery ID.
fn normalize_recovery_id(e: &Env, v: u8) -> u32 {
    match v {
        0 | 1 => u32::from(v),
        27 | 28 => u32::from(v - 27),
        _ => panic_with_error!(e, Secp256k1Eip712VerifierError::InvalidRecoveryId),
    }
}

/// Returns whether `s` is lexicographically greater than the secp256k1
/// half-order, i.e. a malleable high-S value.
fn exceeds_half_order(s: &[u8; 32]) -> bool {
    for (s_byte, bound_byte) in s.iter().zip(HALF_ORDER_BE.iter()) {
        if s_byte > bound_byte {
            return true;
        }
        if s_byte < bound_byte {
            return false;
        }
    }
    false
}

/// Builds the message hash a wallet computes for `personal_sign` over a
/// 32-byte payload: `keccak256(EIP191_PREFIX || digest)`.
fn eip191_message_hash(e: &Env, digest: &BytesN<32>) -> soroban_sdk::Hash<32> {
    let mut message = Bytes::from_slice(e, EIP191_PREFIX);
    message.extend_from_slice(&digest.to_array());
    e.crypto().keccak256(&message)
}

/// Builds the EIP-712 message hash a wallet computes for `signTypedData` with
/// the `LatchAuthorization` struct: `keccak256(0x1901 || domain_separator ||
/// struct_hash)`.
///
/// The domain separator binds the typehash of `LatchAuthorization(uint256
/// digest)`, the domain name, the domain version, and the Soroban network id
/// as the salt. The struct hash binds the typehash and the raw 32-byte auth
/// payload hash carried as the `digest` field.
fn eip712_message_hash(e: &Env, digest: &BytesN<32>) -> soroban_sdk::Hash<32> {
    let typehash = e.crypto().keccak256(&Bytes::from_slice(e, EIP712_TYPEHASH_INPUT));
    let name_hash = e.crypto().keccak256(&Bytes::from_slice(e, EIP712_DOMAIN_NAME));
    let version_hash = e.crypto().keccak256(&Bytes::from_slice(e, EIP712_DOMAIN_VERSION));
    let salt = e.ledger().network_id();

    let mut domain_input = Bytes::from_slice(e, &typehash.to_array()[..]);
    domain_input.extend_from_slice(&name_hash.to_array());
    domain_input.extend_from_slice(&version_hash.to_array());
    domain_input.extend_from_slice(&salt.to_array());
    let domain_separator = e.crypto().keccak256(&domain_input);

    let mut struct_input = Bytes::from_slice(e, &typehash.to_array()[..]);
    struct_input.extend_from_slice(&digest.to_array());
    let struct_hash = e.crypto().keccak256(&struct_input);

    let mut final_input = Bytes::from_slice(e, EIP712_HEADER);
    final_input.extend_from_slice(&domain_separator.to_array());
    final_input.extend_from_slice(&struct_hash.to_array());
    e.crypto().keccak256(&final_input)
}

/// Derives the 20-byte Ethereum address of a recovered 65-byte public key:
/// the last 20 bytes of `keccak256(pubkey_without_the_0x04_prefix)`.
fn ethereum_address(e: &Env, public_key: &BytesN<65>) -> [u8; 20] {
    let key_bytes = public_key.to_array();
    let mut hash_input = [0_u8; 64];
    hash_input.copy_from_slice(&key_bytes[1..65]);
    let digest = e.crypto().keccak256(&Bytes::from_array(e, &hash_input)).to_array();
    let mut address = [0_u8; 20];
    address.copy_from_slice(&digest[12..32]);
    address
}

#[cfg(test)]
mod test;
