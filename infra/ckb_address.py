#!/usr/bin/env python3
"""Print the CKB address and lock args for a private key. Standard library only.

usage: ckb_address.py KEYFILE [testnet|mainnet]
KEYFILE holds 64 hex characters, no 0x prefix (the format fnn reads).
"""
import hashlib
import sys

P = 2**256 - 2**32 - 977
N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
G = (0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798,
     0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8)
# secp256k1_blake160_sighash_all: CKB's default lock, the one fnn funds from
CODE_HASH = "9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8"
CHARS = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"


def add(a, b):
    if a is None:
        return b
    if b is None:
        return a
    if a[0] == b[0]:
        if (a[1] + b[1]) % P == 0:
            return None
        m = 3 * a[0] * a[0] * pow(2 * a[1], -1, P) % P
    else:
        m = (b[1] - a[1]) * pow(b[0] - a[0], -1, P) % P
    x = (m * m - a[0] - b[0]) % P
    return x, (m * (a[0] - x) - a[1]) % P


def pubkey(k):
    r, q = None, G
    while k:
        if k & 1:
            r = add(r, q)
        q = add(q, q)
        k >>= 1
    return bytes([2 + (r[1] & 1)]) + r[0].to_bytes(32, "big")


def polymod(values):
    c = 1
    for v in values:
        t = c >> 25
        c = (c & 0x1FFFFFF) << 5 ^ v
        for i, g in enumerate((0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3)):
            if t >> i & 1:
                c ^= g
    return c


def bech32m(hrp, data):
    bits = "".join(f"{b:08b}" for b in data)
    bits += "0" * (-len(bits) % 5)
    d = [int(bits[i:i + 5], 2) for i in range(0, len(bits), 5)]
    head = [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]
    chk = polymod(head + d + [0] * 6) ^ 0x2BC830A3
    d += [chk >> 5 * (5 - i) & 31 for i in range(6)]
    return hrp + "1" + "".join(CHARS[x] for x in d)


def main():
    net = sys.argv[2] if len(sys.argv) > 2 else "testnet"
    with open(sys.argv[1], encoding="ascii") as f:
        text = f.read().strip()
    if len(text) != 64:
        sys.exit("key file must be exactly 64 hex characters without 0x")
    k = int(text, 16)
    if not 0 < k < N:
        sys.exit("private key out of range")
    args = hashlib.blake2b(pubkey(k), digest_size=32, person=b"ckb-default-hash").digest()[:20]
    # full address format: 0x00 | code_hash | hash_type (type = 1) | args
    payload = b"\x00" + bytes.fromhex(CODE_HASH) + b"\x01" + args
    print(bech32m("ckt" if net == "testnet" else "ckb", payload), "0x" + args.hex())


main()
