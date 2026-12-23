#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
小黑盒 hkey 兼容签名服务（mode=request / mode=report）
算法移植自 renaxm/heybox-sign-local (MIT) 的 src/heybox/native-signature.js
（原始算法参考 Cansiny0320/heybox-daily, MIT）。
输出结构与原第三方 hkey.qcciii.com/hkey 兼容：{"status":"ok","result":{...}}
"""
import base64
import gzip
import hashlib
import hmac
import json
import os
import random
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlparse, parse_qs

APP_VERSION = "1.3.398"
APP_BUILD = "1142"
SHADER_VERSION = "14"

MASK = (1 << 64) - 1
IV = [
    0x6A09E667F3BCC908, 0xBB67AE8584CAA73B, 0x3C6EF372FE94F82B, 0xA54FF53A5F1D36F1,
    0x510E527FADE682D1, 0x9B05688C2B3E6C1F, 0x1F83D9ABFB41BD6B, 0x5BE0CD19137E2179,
]
K = [
    0x428a2f98d728ae22, 0x7137449123ef65cd, 0xb5c0fbcfec4d3b2f, 0xe9b5dba58189dbbc,
    0x3956c25bf348b538, 0x59f111f1b605d019, 0x923f82a4af194f9b, 0xab1c5ed5da6d8118,
    0xd807aa98a3030242, 0x12835b0145706fbe, 0x243185be4ee4b28c, 0x550c7dc3d5ffb4e2,
    0x72be5d74f27b896f, 0x80deb1fe3b1696b1, 0x9bdc06a725c71235, 0xc19bf174cf692694,
    0xe49b69c19ef14ad2, 0xefbe4786384f25e3, 0xfc19dc68b8cd5b5, 0x240ca1cc77ac9c65,
    0x2de92c6f592b0275, 0x4a7484aa6ea6e483, 0x5cb0a9dcbd41fbd4, 0x76f988da831153b5,
    0x983e5152ee66dfab, 0xa831c66d2db43210, 0xb00327c898fb213f, 0xbf597fc7beef0ee4,
    0xc6e00bf33da88fc2, 0xd5a79147930aa725, 0x6ca6351e003826f, 0x142929670a0e6e70,
    0x27b70a8546d22ffc, 0x2e1b21385c26c926, 0x4d2c6dfc5ac42aed, 0x53380d139d95b3df,
    0x650a73548baf63de, 0x766a0abb3c77b2a8, 0x81c2c92e47edaee6, 0x92722c851482353b,
    0xa2bfe8a14cf10364, 0xa81a664bbc423001, 0xc24b8b70d0f89791, 0xc76c51a30654be30,
    0xd192e819d6ef5218, 0xd69906245565a910, 0xf40e35855771202a, 0x106aa07032bbd1b8,
    0x19a4c116b8d2d0c8, 0x1e376c085141ab53, 0x2748774cdf8eeb99, 0x34b0bcb5e19b48a8,
    0x391c0cb3c5c95a63, 0x4ed8aa4ae3418acb, 0x5b9cca4f7763e373, 0x682e6ff3d6b2b8a3,
    0x748f82ee5defb2fc, 0x78a5636f43172f60, 0x84c87814a1f0ab72, 0x8cc702081a6439ec,
    0x7ba0ea2d98160007, 0x7eabf2d0c21f964a, 0x8dbe8d038b409545, 0x90bb1721582e8285,
    0x99a2ad45936d4e61, 0x9f86e289fe03e73a, 0xa84c4472faa9a82f, 0xb3df34fce89e0532,
    0xb99bb8d7b173534f, 0xbc76cbab1aea1f9c, 0xc226a69a780f3cc3, 0xd304f19aa233957d,
    0xde1be20a212129dd, 0xe39bb43755141950, 0xee84927cea48ddd2, 0xf3edd2773c523b67,
    0xfbfdfe53a8d32f2a, 0xbee2c7ab77e9e25, 0xe90181cf1b09e56, 0x25f57204c725bed8,
]


def ror(x, bits):
    return ((x >> bits) | (x << (64 - bits))) & MASK


def _S0(x):
    return ror(x, 21) ^ ror(x, 31) ^ ror(x, 39)


def _S1(x):
    return ror(x, 14) ^ ror(x, 18) ^ ror(x, 41)


def _s0(x):
    return ror(x, 1) ^ ror(x, 8) ^ (x >> 7)


def _s1(x):
    return ror(x, 38) ^ ror(x, 55) ^ (x >> 6)


def _ch(x, y, z):
    return (x & (y ^ z)) ^ y


def _maj(x, y, z):
    return (x & (y | z)) | (y & z)


def custom_sha512(data: bytes) -> bytes:
    size = ((len(data) + 1 + 16 + 127) // 128) * 128
    padded = bytearray(size)
    padded[: len(data)] = data
    padded[len(data)] = 0x80
    bits = len(data) * 8
    padded[size - 16 : size - 8] = (bits >> 64).to_bytes(8, "big")
    padded[size - 8 : size] = (bits & MASK).to_bytes(8, "big")
    state = list(IV)
    for offset in range(0, size, 128):
        W = [0] * 80
        for i in range(16):
            W[i] = int.from_bytes(padded[offset + i * 8 : offset + i * 8 + 8], "big")
        for i in range(16, 80):
            W[i] = (_s1(W[i - 2]) + W[i - 7] + _s0(W[i - 15]) + W[i - 16]) & MASK
        a, b, c, d, e, f, g, h = state
        for i in range(80):
            t1 = (h + _S1(e) + _ch(e, f, g) + K[i] + W[i]) & MASK
            t2 = (_S0(a) + _maj(a, b, c)) & MASK
            a, b, c, d, e, f, g, h = (t1 + t2) & MASK, a, b, c, (d + t1) & MASK, e, f, g
        v = [a, b, c, d, e, f, g, h]
        for i in range(8):
            state[i] = (state[i] + v[i]) & MASK
    return b"".join(x.to_bytes(8, "big") for x in state)


def custom_hmac_sha512(key: bytes, data: bytes) -> bytes:
    if len(key) > 128:
        key = custom_sha512(key)
    ipad = bytearray([0x52] * 128)
    opad = bytearray([0x6C] * 128)
    for i, b in enumerate(key):
        ipad[i] ^= b
        opad[i] ^= b
    return custom_sha512(bytes(opad) + custom_sha512(bytes(ipad) + data))


def ee2(s: str) -> bytes:
    raw = s.encode("utf-8")
    nul = raw.find(b"\x00")
    end = len(raw) if nul < 0 else nul
    out = bytearray(raw[: min(127, end)])
    for i in range(len(out)):
        c = out[i]
        x = (c & 0x7F) ^ 0x37
        out[i] = (((c & 7) << 4) ^ 0x37) if (x == 0 or (i + 1) % 3 == 0) else x
    return bytes(out)


def ee3(s: str) -> bytes:
    out = bytearray(ee2(s))
    for i in range(len(out)):
        c = out[i]
        x = (c & 0x7F) ^ 0x46
        out[i] = (((c & 31) << 2) ^ 0x46) if (x == 0 or (i + 1) % 5 == 0) else x
    return bytes(out)


DAILY_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
HKEY_KEY = b"LFEJGJJOKCEHODNMNFIKKONFBKIHJFKB"


def utc_date_key(time_seconds: int) -> int:
    tm = time.gmtime(int(time_seconds))
    return tm.tm_year * 10000 + tm.tm_mon * 100 + tm.tm_mday


def daily_nonce_alphabet(time_seconds: int) -> str:
    day = utc_date_key(time_seconds)
    return "".join(DAILY_ALPHABET[(day + 705 + i * 7) % 62] for i in range(32))


def make_native_nonce(time_seconds: int) -> str:
    alpha = daily_nonce_alphabet(time_seconds)
    return "".join(alpha[b % len(alpha)] for b in os.urandom(32))


def reflected_crc32(data: bytes, poly: int) -> int:
    crc = 0xFFFFFFFF
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ (poly if (crc & 1) else 0)
    return (crc ^ 0xFFFFFFFF) & 0xFFFFFFFF


def normalize_path(path: str) -> str:
    parts = [p for p in str(path).split("/") if p]
    return "/" + "/".join(parts) + "/"


def sign_native(path: str, time_str: str, debug_info: str, os_version: str, version: str) -> dict:
    digest = hmac.new(HKEY_KEY, (path + time_str + debug_info).encode("utf-8"), hashlib.sha512).digest()
    h = custom_hmac_sha512(ee2(path + time_str), ee3(debug_info + os_version + version))
    return {
        "_time": time_str,
        "nonce": make_native_nonce(int(time_str)),
        "hkey": format(reflected_crc32(digest, 0x88A4B5A0), "X"),
        "_rnd": "%s:%s" % (SHADER_VERSION, format(reflected_crc32(h.hex().encode("ascii"), 0xAD350290), "X")),
    }


REPORT_PUBLIC_KEY = (
    "-----BEGIN PUBLIC KEY-----\n"
    "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDZgjVwAiKTjZ55nG+mW6r3TSU4"
    "ECvNYqDMIS/bhCj2QaH5GI/KZb2TBp+CBvUj9SLFnmJQ0kzHzHoGZCQ88VevCffF"
    "7JePGF9cmKQqotlfTKbV4oxV5iLz7JSG6b/Vg7AXtrTolNtWsa8HiB0tI0YClYaQ"
    "lOXm4UxLeSxQwSFETwIDAQAB\n"
    "-----END PUBLIC KEY-----\n"
)
REPORT_IV = "abcdefghijklmnop"


def android_b64(data: bytes) -> str:
    s = base64.b64encode(data).decode("ascii")
    lines = [s[i : i + 76] for i in range(0, len(s), 76)]
    return "\n".join(lines) + "\n"


def encrypt_report(text_payload: str, time_str: str) -> dict:
    aes_key = os.urandom(8).hex()          # 16 ascii chars = 16 byte AES key
    compressed = gzip.compress(text_payload.encode("utf-8"), mtime=0)
    p = subprocess.run(
        ["openssl", "enc", "-aes-128-cbc", "-K", aes_key.encode("ascii").hex(),
         "-iv", REPORT_IV.encode("ascii").hex(), "-nosalt"],
        input=compressed, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True,
    )
    data = android_b64(p.stdout)
    with tempfile.NamedTemporaryFile(delete=False) as kf:
        kf.write(REPORT_PUBLIC_KEY.encode("ascii"))
        keyfile = kf.name
    try:
        p2 = subprocess.run(
            ["openssl", "pkeyutl", "-encrypt", "-pubin", "-inkey", keyfile,
             "-pkeyopt", "rsa_padding_mode:pkcs1"],
            input=aes_key.encode("ascii"), stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True,
        )
    finally:
        try:
            os.unlink(keyfile)
        except OSError:
            pass
    key = android_b64(p2.stdout)
    sid = hashlib.md5((key + time_str).encode("utf-8")).hexdigest() + hashlib.md5(data.encode("utf-8")).hexdigest()
    return {"data": data, "key": key, "sid": sid, "time": time_str}


def make_local_signature(imei: str, heybox_id: str, path: str, time_str: str,
                         os_version: str, text_payload=None) -> dict:
    sig = sign_native(
        path=normalize_path(path),
        time_str=time_str,
        debug_info=imei + heybox_id,
        os_version=os_version,
        version=APP_VERSION,
    )
    result = {
        "hkey": sig["hkey"],
        "_rnd": sig["_rnd"],
        "version": APP_VERSION,
        "build": APP_BUILD,
        "time": time_str,
        "nonce": sig["nonce"],
    }
    if text_payload is not None:
        result.update(encrypt_report(text_payload, time_str))
    return result


def handle_request(params: dict) -> dict:
    """mode=request: params = path,time,imei,heybox_id,os_version"""
    for k in ("path", "time", "imei", "heybox_id"):
        if not params.get(k):
            raise ValueError("missing " + k)
    return make_local_signature(
        imei=str(params["imei"]),
        heybox_id=str(params["heybox_id"]),
        path=str(params["path"]),
        time_str=str(params["time"]),
        os_version=str(params.get("os_version") or "9"),
    )


def handle_report(body: dict) -> dict:
    for k in ("path", "time", "imei", "heybox_id", "text"):
        if body.get(k) in (None, ""):
            raise ValueError("missing " + k)
    return make_local_signature(
        imei=str(body["imei"]),
        heybox_id=str(body["heybox_id"]),
        path=str(body["path"]),
        time_str=str(body["time"]),
        os_version=str(body.get("os_version") or "9"),
        text_payload=str(body["text"]),
    )


if __name__ == "__main__":
    # 自测: python3 hkey_server.py selftest  → 打印一组签名用于与 JS 参考实现对比
    if len(sys.argv) > 1 and sys.argv[1] == "selftest":
        print(json.dumps(make_local_signature(
            "4187fb55b1be198a", "88854293", "/task/sign_v3/get_sign_state", "1766450000", "9"), ensure_ascii=False))
        r = make_local_signature("4187fb55b1be198a", "88854293", "/account/data_report/", "1766450000", "9",
                                 '{"events":[]}')
        print(json.dumps({"hkey": r["hkey"], "_rnd": r["_rnd"], "sid_len": len(r["sid"]), "data_len": len(r["data"]),
                          "key_len": len(r["key"])}))
        sys.exit(0)
