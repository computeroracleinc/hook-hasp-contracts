#![cfg(test)]

extern crate std;

use k256::{
    ecdsa::{RecoveryId, Signature, SigningKey},
    SecretKey,
};
use soroban_sdk::{
    testutils::storage::{Instance as _, Persistent as _, Temporary as _},
    Bytes, BytesN, Env, Vec,
};

use super::{
    EIP191_PREFIX, EIP712_DOMAIN_NAME, EIP712_DOMAIN_VERSION, EIP712_HEADER,
    EIP712_TYPEHASH_INPUT, MODE_EIP191, MODE_EIP712, Secp256k1Eip712Verifier,
    Secp256k1Eip712VerifierClient,
};

const TEST_PAYLOAD: [u8; 32] = [
    0x4b, 0xb7, 0xa8, 0xb9, 0x96, 0x09, 0xb0, 0xb8, 0xb1, 0xd5, 0x34, 0x69, 0x4b, 0xb1, 0xf3, 0x1f,
    0x12, 0x91, 0x38, 0xa2, 0xf2, 0xa1, 0x1f, 0x8e, 0x87, 0x02, 0xee, 0xdb, 0xb7, 0x92, 0x92, 0x2e,
];

/// The secp256k1 group order `n`, big-endian:
/// `FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141`.
const ORDER_BE: [u8; 32] = [
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
    0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFE,
    0xBA, 0xAE, 0xDC, 0xE6, 0xAF, 0x48, 0xA0, 0x3B,
    0xBF, 0xD2, 0x5E, 0x8C, 0xD0, 0x36, 0x41, 0x41,
];

fn test_signing_key() -> SigningKey {
    let secret_bytes: [u8; 32] = [
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25,
        26, 27, 28, 29, 30, 31, 32,
    ];
    let secret = SecretKey::from_slice(&secret_bytes).unwrap();
    SigningKey::from(&secret)
}

fn test_signing_key_2() -> SigningKey {
    let secret_bytes: [u8; 32] = [
        32, 31, 30, 29, 28, 27, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10,
        9, 8, 7, 6, 5, 4, 3, 2, 1,
    ];
    let secret = SecretKey::from_slice(&secret_bytes).unwrap();
    SigningKey::from(&secret)
}

fn public_key_bytes(signing_key: &SigningKey) -> [u8; 65] {
    let encoded = signing_key.verifying_key().to_encoded_point(false);
    let mut bytes = [0_u8; 65];
    bytes.copy_from_slice(encoded.as_bytes());
    bytes
}

fn recoverable_signature_bytes(signature: &Signature, recovery_id: RecoveryId) -> [u8; 65] {
    let mut bytes = [0_u8; 65];
    bytes[..64].copy_from_slice(&signature.to_bytes());
    bytes[64] = recovery_id.to_byte();
    bytes
}

/// Signs the message hash the wallet is modeled as having produced (the
/// EIP-191 or EIP-712 digest over `TEST_PAYLOAD`) and returns the
/// `r || s || recovery_id` triple.
fn sign_message_hash(signing_key: &SigningKey, message_hash: &[u8; 32]) -> [u8; 65] {
    let (signature, recovery_id) = signing_key.sign_prehash_recoverable(message_hash).unwrap();
    recoverable_signature_bytes(&signature, recovery_id)
}

/// Assembles the 66-byte envelope `mode[1] || r[32] || s[32] || v[1]` from the
/// `r || s || recovery_id` triple, keeping the raw recovery ID as the default
/// `v` byte.
fn envelope_array(mode: u8, signature: &[u8; 65]) -> [u8; 66] {
    let mut envelope = [0_u8; 66];
    envelope[0] = mode;
    envelope[1..65].copy_from_slice(&signature[..64]);
    envelope[65] = signature[64];
    envelope
}

fn envelope(e: &Env, mode: u8, signature: &[u8; 65]) -> Bytes {
    Bytes::from_array(&e, &envelope_array(mode, signature))
}

fn envelope_with_v(e: &Env, mode: u8, signature: &[u8; 65], v: u8) -> Bytes {
    let mut envelope_bytes = envelope_array(mode, signature);
    envelope_bytes[65] = v;
    Bytes::from_array(&e, &envelope_bytes)
}

/// Host-level keccak256 over an assembled byte slice. Both the contract and
/// these tests build their hashing inputs from the same constants, so contract
/// and test agree by construction — and EIP-191/EIP-712 hashing is fully
/// deterministic, which is what lets ethers.js/viem/MetaMask reproduce the
/// same digests off-chain (see the spec doc for the exact reproduction steps).
fn keccak(e: &Env, input: &[u8]) -> [u8; 32] {
    e.crypto().keccak256(&Bytes::from_slice(e, input)).to_array()
}

/// The digest an EVM wallet signs for `personal_sign` of a 32-byte payload:
/// `keccak256(b"\x19Ethereum Signed Message:\n32" || payload)`.
fn eip191_message_hash(e: &Env, digest: &[u8; 32]) -> [u8; 32] {
    let mut message = [0_u8; 60];
    message[..EIP191_PREFIX.len()].copy_from_slice(EIP191_PREFIX);
    message[EIP191_PREFIX.len()..].copy_from_slice(digest);
    keccak(e, &message)
}

/// The digest an EVM wallet signs for `signTypedData_v4` with the
/// `LatchAuthorization` struct: `keccak256(0x1901 || domain_separator ||
/// struct_hash)`, with the domain salt taken from the test Env's own network
/// id so the test tracks whichever network the host models.
fn eip712_message_hash(e: &Env, digest: &[u8; 32]) -> [u8; 32] {
    let typehash = keccak(e, EIP712_TYPEHASH_INPUT);
    let name_hash = keccak(e, EIP712_DOMAIN_NAME);
    let version_hash = keccak(e, EIP712_DOMAIN_VERSION);
    let salt = e.ledger().network_id().to_array();

    let mut domain_input = [0_u8; 128];
    domain_input[..32].copy_from_slice(&typehash);
    domain_input[32..64].copy_from_slice(&name_hash);
    domain_input[64..96].copy_from_slice(&version_hash);
    domain_input[96..].copy_from_slice(&salt);
    let domain_separator = keccak(e, &domain_input);

    let mut struct_input = [0_u8; 64];
    struct_input[..32].copy_from_slice(&typehash);
    struct_input[32..].copy_from_slice(digest);
    let struct_hash = keccak(e, &struct_input);

    let mut final_input = [0_u8; 66];
    final_input[..EIP712_HEADER.len()].copy_from_slice(EIP712_HEADER);
    final_input[EIP712_HEADER.len()..34].copy_from_slice(&domain_separator);
    final_input[34..].copy_from_slice(&struct_hash);
    keccak(e, &final_input)
}

/// The last 20 bytes of `keccak256(pubkey_without_the_0x04_prefix)` — the
/// Ethereum address form of a recovered signer, derived with the host's own
/// keccak256 so the test matches the contract's derivation exactly.
fn ethereum_address(e: &Env, public_key: &[u8; 65]) -> [u8; 20] {
    let mut hash_input = [0_u8; 64];
    hash_input.copy_from_slice(&public_key[1..65]);
    let digest = keccak(e, &hash_input);
    let mut address = [0_u8; 20];
    address.copy_from_slice(&digest[12..32]);
    address
}

fn register_verifier(e: &Env) -> Secp256k1Eip712VerifierClient<'_> {
    let address = e.register(Secp256k1Eip712Verifier, ());
    Secp256k1Eip712VerifierClient::new(e, &address)
}

fn valid_eip712_inputs(e: &Env) -> (Bytes, Bytes, Bytes) {
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    (
        Bytes::from_array(&e, &TEST_PAYLOAD),
        Bytes::from_array(&e, &public_key_bytes(&signing_key)),
        Bytes::from_array(&e, &envelope_array(MODE_EIP712, &signature)),
    )
}

#[test]
fn verify_eip191_valid_signature_with_raw_v() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip191_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);

    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let envelope = envelope(&e, MODE_EIP191, &signature);

    assert!(client.verify(&hash, &public_key, &envelope));
}

#[test]
fn verify_eip191_accepts_ethereum_v_offset() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip191_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);

    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let envelope = envelope_with_v(&e, MODE_EIP191, &signature, signature[64] + 27);

    assert!(client.verify(&hash, &public_key, &envelope));
}

#[test]
fn verify_eip712_valid_signature_with_raw_v() {
    let e = Env::default();
    let client = register_verifier(&e);
    let (hash, public_key, envelope) = valid_eip712_inputs(&e);

    assert!(client.verify(&hash, &public_key, &envelope));
}

#[test]
fn verify_eip712_accepts_ethereum_v_offset() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);

    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let envelope = envelope_with_v(&e, MODE_EIP712, &signature, signature[64] + 27);

    assert!(client.verify(&hash, &public_key, &envelope));
}

#[test]
fn verify_eip191_address_form_key_succeeds() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let public_key = public_key_bytes(&signing_key);
    let message_hash = eip191_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);

    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let address = Bytes::from_array(&e, &ethereum_address(&e, &public_key));
    let envelope = envelope(&e, MODE_EIP191, &signature);

    assert!(client.verify(&hash, &address, &envelope));
}

#[test]
fn verify_eip712_address_form_key_succeeds() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let public_key = public_key_bytes(&signing_key);
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);

    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let address = Bytes::from_array(&e, &ethereum_address(&e, &public_key));
    let envelope = envelope(&e, MODE_EIP712, &signature);

    assert!(client.verify(&hash, &address, &envelope));
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn verify_rejects_short_hash() {
    let e = Env::default();
    let client = register_verifier(&e);
    let (hash, public_key, envelope) = valid_eip712_inputs(&e);
    let _ = (hash, public_key, envelope);

    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let envelope = envelope(&e, MODE_EIP712, &signature);

    client.verify(&Bytes::from_array(&e, &[0_u8; 31]), &public_key, &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #1)")]
fn verify_rejects_long_hash() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let envelope = envelope(&e, MODE_EIP712, &signature);

    client.verify(&Bytes::from_array(&e, &[0_u8; 33]), &public_key, &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn verify_rejects_short_envelope() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let envelope_bytes = envelope_array(MODE_EIP712, &signature);
    let short_envelope = Bytes::from_slice(&e, &envelope_bytes[..65]);

    client.verify(&hash, &public_key, &short_envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #4)")]
fn verify_rejects_long_envelope() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let mut envelope_bytes = envelope_array(MODE_EIP712, &signature);
    let mut long_envelope = [0_u8; 67];
    long_envelope[..66].copy_from_slice(&envelope_bytes);
    long_envelope[66] = 0;
    envelope_bytes = long_envelope.try_into().unwrap_or(envelope_bytes);
    let long_envelope = Bytes::from_array(&e, &envelope_bytes);

    client.verify(&hash, &public_key, &long_envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn verify_rejects_unknown_mode_byte() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let envelope = envelope(&e, 0x03, &signature);

    client.verify(&hash, &public_key, &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn verify_rejects_invalid_v_two() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let envelope = envelope_with_v(&e, MODE_EIP712, &signature, 2);

    client.verify(&hash, &public_key, &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #6)")]
fn verify_rejects_invalid_v_twenty_six() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let envelope = envelope_with_v(&e, MODE_EIP712, &signature, 26);

    client.verify(&hash, &public_key, &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn verify_rejects_wrong_digest() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    // Sign the wrapped TEST_PAYLOAD digest, then verify against a different
    // authorization hash: recovery succeeds but yields a different signer.
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let envelope = envelope(&e, MODE_EIP712, &signature);

    client.verify(&Bytes::from_array(&e, &[0xff_u8; 32]), &public_key, &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn verify_rejects_wrong_key() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let wrong_key = Bytes::from_array(&e, &public_key_bytes(&test_signing_key_2()));
    let envelope = envelope(&e, MODE_EIP712, &signature);

    client.verify(&hash, &wrong_key, &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn verify_rejects_flipped_recovery_id() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    // Flipping the recovery bit makes recovery yield the sibling candidate
    // public key, which cannot equal the registered key — KeyMismatch.
    let flipped_v = signature[64] ^ 1;
    let envelope = envelope_with_v(&e, MODE_EIP712, &signature, flipped_v);

    client.verify(&hash, &public_key, &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn verify_rejects_cross_mode_signature_mismatch() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    // A wallet that signed the EIP-191 message cannot satisfy the EIP-712
    // wrapper: the recovered signer is derived from a different digest.
    let message_hash = eip191_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));
    let envelope = envelope(&e, MODE_EIP712, &signature);

    client.verify(&hash, &public_key, &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #7)")]
fn verify_rejects_high_s_signature() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);

    // s = n - 1: negating the fixed s value modulo the group order is plain
    // byte arithmetic here because the order constant's final byte is 0x41,
    // so decrementing it yields n - 1 exactly. The result is far above the
    // half-order bound.
    let mut high_s = ORDER_BE;
    high_s[31] -= 1;

    let mut envelope_bytes = envelope_array(MODE_EIP712, &signature);
    envelope_bytes[33..65].copy_from_slice(&high_s);
    let envelope = Bytes::from_array(&e, &envelope_bytes);
    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let public_key = Bytes::from_array(&e, &public_key_bytes(&signing_key));

    // The envelope's hash, key, mode, and v byte are all valid, so the low-S
    // gate is the first check that can fail — it panics with the dedicated
    // high-S error before any host recovery is attempted.
    client.verify(&hash, &public_key, &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn verify_rejects_invalid_key_length() {
    let e = Env::default();
    let client = register_verifier(&e);
    let (hash, _, envelope) = valid_eip712_inputs(&e);
    let invalid_key = Bytes::from_array(&e, &[0x04_u8; 33]);

    client.verify(&hash, &invalid_key, &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #3)")]
fn verify_rejects_disallowed_prefix() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let mut key_bytes = public_key_bytes(&signing_key);
    key_bytes[0] = 0x02;
    let envelope = envelope(&e, MODE_EIP712, &signature);

    client.verify(&hash, &Bytes::from_array(&e, &key_bytes), &envelope);
}

#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn verify_rejects_address_key_mismatch() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let public_key = public_key_bytes(&signing_key);
    let message_hash = eip712_message_hash(&e, &TEST_PAYLOAD);
    let signature = sign_message_hash(&signing_key, &message_hash);
    let hash = Bytes::from_array(&e, &TEST_PAYLOAD);
    let mut address = ethereum_address(&e, &public_key);
    address[0] ^= 1;
    let envelope = envelope(&e, MODE_EIP712, &signature);

    client.verify(&hash, &Bytes::from_array(&e, &address), &envelope);
}

#[test]
fn canonicalize_key_is_identity_for_pubkey_form() {
    let e = Env::default();
    let client = register_verifier(&e);
    let key_bytes = public_key_bytes(&test_signing_key());
    let key = Bytes::from_array(&e, &key_bytes);

    let canonical = client.canonicalize_key(&key);

    assert_eq!(canonical, Bytes::from_array(&e, &key_bytes));
    assert_eq!(canonical.len(), 65);
}

#[test]
fn canonicalize_key_is_identity_for_address_form() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let public_key = public_key_bytes(&signing_key);
    let address = ethereum_address(&e, &public_key);
    let key = Bytes::from_array(&e, &address);

    let canonical = client.canonicalize_key(&key);

    assert_eq!(canonical, Bytes::from_array(&e, &address));
    assert_eq!(canonical.len(), 20);
}

#[test]
fn canonicalize_key_preserves_distinct_forms() {
    let e = Env::default();
    let client = register_verifier(&e);
    let signing_key = test_signing_key();
    let public_key = public_key_bytes(&signing_key);
    let address = ethereum_address(&e, &public_key);

    let canonical_pubkey = client.canonicalize_key(&Bytes::from_array(&e, &public_key));
    let canonical_address = client.canonicalize_key(&Bytes::from_array(&e, &address));

    assert_ne!(canonical_pubkey, canonical_address);
}

#[test]
#[should_panic(expected = "Error(Contract, #2)")]
fn canonicalize_key_rejects_wrong_length() {
    let e = Env::default();
    let client = register_verifier(&e);

    client.canonicalize_key(&Bytes::from_array(&e, &[0x04_u8; 33]));
}

#[test]
fn batch_canonicalize_key_preserves_length_and_order() {
    let e = Env::default();
    let client = register_verifier(&e);
    let pubkey_bytes_a = public_key_bytes(&test_signing_key());
    let pubkey_bytes_b = public_key_bytes(&test_signing_key_2());
    let address_bytes = ethereum_address(&e, &pubkey_bytes_a);
    let key_a = Bytes::from_array(&e, &pubkey_bytes_a);
    let key_b = Bytes::from_array(&e, &pubkey_bytes_b);
    let key_c = Bytes::from_array(&e, &address_bytes);
    let keys = Vec::from_array(&e, [key_a, key_b, key_c]);

    let canonical = client.batch_canonicalize_key(&keys);

    assert_eq!(canonical.len(), 3);
    assert_eq!(canonical.get(0).unwrap(), Bytes::from_array(&e, &pubkey_bytes_a));
    assert_eq!(canonical.get(1).unwrap(), Bytes::from_array(&e, &pubkey_bytes_b));
    assert_eq!(canonical.get(2).unwrap(), Bytes::from_array(&e, &address_bytes));
}

#[test]
fn batch_canonicalize_key_single_matches_canonicalize_key() {
    let e = Env::default();
    let client = register_verifier(&e);
    let key_bytes = public_key_bytes(&test_signing_key());
    let key = Bytes::from_array(&e, &key_bytes);
    let keys = Vec::from_array(&e, [key.clone()]);

    assert_eq!(client.batch_canonicalize_key(&keys).get(0).unwrap(), client.canonicalize_key(&key));
}

#[test]
fn batch_canonicalize_key_accepts_empty_input() {
    let e = Env::default();
    let client = register_verifier(&e);

    assert!(client.batch_canonicalize_key(&Vec::new(&e)).is_empty());
}

#[test]
fn verifier_calls_write_no_contract_storage() {
    let e = Env::default();
    let address = e.register(Secp256k1Eip712Verifier, ());
    let client = Secp256k1Eip712VerifierClient::new(&e, &address);
    let (hash, public_key, envelope) = valid_eip712_inputs(&e);

    assert!(client.verify(&hash, &public_key, &envelope));
    let verify_resources = e.cost_estimate().resources();
    assert_eq!(verify_resources.write_entries, 0);

    client.canonicalize_key(&public_key);
    assert_eq!(e.cost_estimate().resources().write_entries, 0);

    let keys = Vec::from_array(&e, [public_key]);
    client.batch_canonicalize_key(&keys);
    assert_eq!(e.cost_estimate().resources().write_entries, 0);

    e.as_contract(&address, || {
        assert!(e.storage().instance().all().is_empty());
        assert!(e.storage().persistent().all().is_empty());
        assert!(e.storage().temporary().all().is_empty());
    });

    std::println!("representative wallet-wrapped verify resources: {verify_resources:#?}");
}

#[test]
fn test_gas_calibration_and_resource_bounds_v22() {
    let e = Env::default();
    let address = e.register(Secp256k1Eip712Verifier, ());
    let client = Secp256k1Eip712VerifierClient::new(&e, &address);
    let (hash, public_key, envelope) = valid_eip712_inputs(&e);

    // Reset budget before benchmarking wallet-wrapped secp256k1 verify under
    // Host v22 parameters
    e.cost_estimate().budget().reset_default();

    assert!(client.verify(&hash, &public_key, &envelope));

    let cpu_cost = e.cost_estimate().budget().cpu_instruction_cost();
    let mem_cost = e.cost_estimate().budget().memory_bytes_cost();

    const TX_MAX_CPU_INSTRUCTIONS: u64 = 100_000_000;
    const TX_MAX_MEMORY_BYTES: u64 = 41_943_040; // 40 MiB

    assert!(cpu_cost > 0, "CPU cost must be metered");
    assert!(mem_cost > 0, "Memory cost must be metered");
    assert!(
        cpu_cost < TX_MAX_CPU_INSTRUCTIONS,
        "CPU cost {} exceeds transaction limit {}",
        cpu_cost,
        TX_MAX_CPU_INSTRUCTIONS
    );
    assert!(
        mem_cost < TX_MAX_MEMORY_BYTES,
        "Memory cost {} exceeds transaction limit {}",
        mem_cost,
        TX_MAX_MEMORY_BYTES
    );
}
