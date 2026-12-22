#pragma once
// Validated access to request parameters.
#include <cmath>
#include <cstdint>
#include <string>

#include "errors.hpp"
#include "json.hpp"

namespace pos {

using json = nlohmann::json;

inline std::string str(const json& p, const char* key, const std::string& def = "") {
    const auto it = p.find(key);
    if (it == p.end() || it->is_null()) return def;
    if (!it->is_string()) throw AppError("invalid_input", key);
    return it->get<std::string>();
}

inline std::string trim(std::string s) {
    const auto a = s.find_first_not_of(" \t\r\n");
    if (a == std::string::npos) return "";
    const auto b = s.find_last_not_of(" \t\r\n");
    return s.substr(a, b - a + 1);
}

inline std::string required(const json& p, const char* key) {
    const std::string v = trim(str(p, key));
    if (v.empty()) throw AppError("required", key);
    return v;
}

inline double num(const json& p, const char* key, double def = 0.0) {
    const auto it = p.find(key);
    if (it == p.end() || it->is_null()) return def;
    if (!it->is_number()) throw AppError("invalid_input", key);
    const double v = it->get<double>();
    if (!std::isfinite(v) || std::fabs(v) > 1e12) throw AppError("invalid_input", key);
    return v;
}

// Non-negative money amount in paisa.
inline std::int64_t money(const json& p, const char* key, std::int64_t def = 0) {
    const double v = num(p, key, static_cast<double>(def));
    if (v < 0) throw AppError("invalid_input", key);
    return std::llround(v);
}

inline std::int64_t integer(const json& p, const char* key, std::int64_t def = 0) {
    return std::llround(num(p, key, static_cast<double>(def)));
}

inline std::int64_t id_of(const json& p, const char* key = "id") {
    const std::int64_t v = integer(p, key, 0);
    if (v <= 0) throw AppError("required", key);
    return v;
}

inline bool flag(const json& p, const char* key, bool def = false) {
    const auto it = p.find(key);
    if (it == p.end() || it->is_null()) return def;
    if (it->is_boolean()) return it->get<bool>();
    if (it->is_number()) return it->get<double>() != 0;
    throw AppError("invalid_input", key);
}

inline double round3(double v) { return std::round(v * 1000.0) / 1000.0; }

// Empty string is allowed; otherwise the value must look like YYYY-MM-DD.
inline std::string date_of(const json& p, const char* key) {
    const std::string v = trim(str(p, key));
    if (v.empty()) return v;
    bool ok = v.size() == 10 && v[4] == '-' && v[7] == '-';
    for (size_t i = 0; ok && i < v.size(); ++i)
        if (i != 4 && i != 7 && (v[i] < '0' || v[i] > '9')) ok = false;
    if (ok) {
        const int m = std::stoi(v.substr(5, 2)), d = std::stoi(v.substr(8, 2));
        ok = m >= 1 && m <= 12 && d >= 1 && d <= 31;
    }
    if (!ok) throw AppError("invalid_date", key);
    return v;
}

// Escapes %, _ and \ so user text is matched literally with LIKE ... ESCAPE '\'.
inline std::string like(const std::string& s) {
    std::string out = "%";
    for (const char c : s) {
        if (c == '%' || c == '_' || c == '\\') out += '\\';
        out += c;
    }
    return out + "%";
}

}  // namespace pos
