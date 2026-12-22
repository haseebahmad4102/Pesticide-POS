#pragma once
// `code` is a stable identifier that the UI translates into English or Urdu.
// `detail` carries extra context such as a product name.
#include <stdexcept>
#include <string>

namespace pos {

class AppError : public std::runtime_error {
public:
    AppError(std::string code, std::string detail = "")
        : std::runtime_error(code + (detail.empty() ? "" : ": " + detail)),
          code_(std::move(code)),
          detail_(std::move(detail)) {}
    const std::string& code() const { return code_; }
    const std::string& detail() const { return detail_; }

private:
    std::string code_;
    std::string detail_;
};

}  // namespace pos
