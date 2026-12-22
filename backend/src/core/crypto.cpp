#include "crypto.hpp"

#include <array>
#include <cstdint>
#include <cstring>
#include <random>
#include <vector>

namespace pos::crypto {
namespace {

using Digest = std::array<std::uint8_t, 32>;

class Sha256 {
public:
    void update(const std::uint8_t* data, size_t len) {
        total_ += len;
        while (len > 0) {
            const size_t take = std::min(len, sizeof(buf_) - used_);
            std::memcpy(buf_ + used_, data, take);
            used_ += take;
            data += take;
            len -= take;
            if (used_ == sizeof(buf_)) {
                block(buf_);
                used_ = 0;
            }
        }
    }

    Digest finish() {
        const std::uint64_t bits = total_ * 8;
        const std::uint8_t one = 0x80, zero = 0;
        update(&one, 1);
        while (used_ != 56) update(&zero, 1);
        std::uint8_t len[8];
        for (int i = 0; i < 8; ++i) len[i] = static_cast<std::uint8_t>(bits >> (56 - 8 * i));
        update(len, 8);
        Digest out{};
        for (int i = 0; i < 32; ++i) out[i] = static_cast<std::uint8_t>(h_[i / 4] >> (24 - 8 * (i % 4)));
        return out;
    }

private:
    static std::uint32_t rotr(std::uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }

    void block(const std::uint8_t* p) {
        static constexpr std::uint32_t k[64] = {
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
        std::uint32_t w[64];
        for (int i = 0; i < 16; ++i)
            w[i] = (std::uint32_t(p[4 * i]) << 24) | (std::uint32_t(p[4 * i + 1]) << 16) |
                   (std::uint32_t(p[4 * i + 2]) << 8) | std::uint32_t(p[4 * i + 3]);
        for (int i = 16; i < 64; ++i) {
            const std::uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
            const std::uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }
        std::uint32_t a = h_[0], b = h_[1], c = h_[2], d = h_[3], e = h_[4], f = h_[5], g = h_[6], h = h_[7];
        for (int i = 0; i < 64; ++i) {
            const std::uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const std::uint32_t t1 = h + S1 + ((e & f) ^ (~e & g)) + k[i] + w[i];
            const std::uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const std::uint32_t t2 = S0 + ((a & b) ^ (a & c) ^ (b & c));
            h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
        }
        h_[0] += a; h_[1] += b; h_[2] += c; h_[3] += d; h_[4] += e; h_[5] += f; h_[6] += g; h_[7] += h;
    }

    std::uint32_t h_[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
    std::uint8_t buf_[64] = {};
    size_t used_ = 0;
    std::uint64_t total_ = 0;
};

Digest sha256(const std::uint8_t* d, size_t n) {
    Sha256 s;
    s.update(d, n);
    return s.finish();
}

std::string hex(const std::uint8_t* d, size_t n) {
    static const char* digits = "0123456789abcdef";
    std::string out;
    out.reserve(n * 2);
    for (size_t i = 0; i < n; ++i) {
        out += digits[d[i] >> 4];
        out += digits[d[i] & 15];
    }
    return out;
}

}  // namespace

std::string random_hex(size_t bytes) {
    std::random_device rd;  // OS CSPRNG on Windows and Linux
    std::vector<std::uint8_t> buf(bytes);
    for (auto& b : buf) b = static_cast<std::uint8_t>(rd() & 0xff);
    return hex(buf.data(), buf.size());
}

std::string sha256_hex(const std::string& data) {
    const Digest d = sha256(reinterpret_cast<const std::uint8_t*>(data.data()), data.size());
    return hex(d.data(), d.size());
}

std::string pbkdf2_hex(const std::string& password, const std::string& salt, int iterations) {
    std::uint8_t key[64] = {};
    if (password.size() > 64) {
        const Digest d = sha256(reinterpret_cast<const std::uint8_t*>(password.data()), password.size());
        std::memcpy(key, d.data(), d.size());
    } else {
        std::memcpy(key, password.data(), password.size());
    }
    std::uint8_t ipad[64], opad[64];
    for (int i = 0; i < 64; ++i) {
        ipad[i] = key[i] ^ 0x36;
        opad[i] = key[i] ^ 0x5c;
    }
    Sha256 inner, outer;
    inner.update(ipad, 64);
    outer.update(opad, 64);
    const auto hmac = [&](const std::uint8_t* msg, size_t n) {
        Sha256 i = inner;
        i.update(msg, n);
        const Digest id = i.finish();
        Sha256 o = outer;
        o.update(id.data(), id.size());
        return o.finish();
    };

    std::vector<std::uint8_t> first(salt.begin(), salt.end());
    first.insert(first.end(), {0, 0, 0, 1});
    Digest u = hmac(first.data(), first.size());
    Digest t = u;
    for (int i = 1; i < iterations; ++i) {
        u = hmac(u.data(), u.size());
        for (size_t j = 0; j < t.size(); ++j) t[j] ^= u[j];
    }
    return hex(t.data(), t.size());
}

bool equal(const std::string& a, const std::string& b) {
    if (a.size() != b.size()) return false;
    unsigned char diff = 0;
    for (size_t i = 0; i < a.size(); ++i) diff |= static_cast<unsigned char>(a[i] ^ b[i]);
    return diff == 0;
}

}  // namespace pos::crypto
