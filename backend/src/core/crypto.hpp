#pragma once
#include <string>

namespace pos::crypto {

std::string random_hex(size_t bytes);
// PBKDF2-HMAC-SHA256, 32 byte key, returned as hex.
std::string pbkdf2_hex(const std::string& password, const std::string& salt, int iterations);
std::string sha256_hex(const std::string& data);
// Constant time comparison.
bool equal(const std::string& a, const std::string& b);

}  // namespace pos::crypto
