// pos-backend: JSON-lines RPC over stdin/stdout.
// Usage: pos-backend --data <directory>
// Request : {"id":1,"method":"products.list","token":"...","params":{}}
// Response: {"id":1,"ok":true,"result":...} or {"id":1,"ok":false,"error":{"code":"...","detail":"..."}}
#include <iostream>
#include <string>

#include "app.hpp"

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <windows.h>
// shellapi.h must come after windows.h
#include <shellapi.h>
#endif

namespace {

// Command line arguments as UTF-8, so Urdu or other non-ASCII user folders work on Windows.
std::string data_dir_from_args(int argc, char** argv) {
#ifdef _WIN32
    (void)argc;
    (void)argv;
    int n = 0;
    LPWSTR* w = CommandLineToArgvW(GetCommandLineW(), &n);
    std::string out = "data";
    for (int i = 1; w && i + 1 < n; ++i) {
        if (std::wstring(w[i]) != L"--data") continue;
        const int len = WideCharToMultiByte(CP_UTF8, 0, w[i + 1], -1, nullptr, 0, nullptr, nullptr);
        out.assign(static_cast<size_t>(len), '\0');
        WideCharToMultiByte(CP_UTF8, 0, w[i + 1], -1, out.data(), len, nullptr, nullptr);
        out.resize(static_cast<size_t>(len - 1));
    }
    if (w) LocalFree(w);
    return out;
#else
    for (int i = 1; i + 1 < argc; ++i)
        if (std::string(argv[i]) == "--data") return argv[i + 1];
    return "data";
#endif
}

}  // namespace

int main(int argc, char** argv) {
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    std::ios::sync_with_stdio(false);
    try {
        pos::App app(data_dir_from_args(argc, argv));
        std::cout << R"({"event":"ready"})" << '\n' << std::flush;
        std::string line;
        while (std::getline(std::cin, line)) {
            if (line.empty() || line == "\r") continue;
            const auto request = nlohmann::json::parse(line, nullptr, false);
            const auto response = request.is_discarded()
                                      ? nlohmann::json{{"id", nullptr}, {"ok", false}, {"error", {{"code", "invalid_input"}}}}
                                      : app.handle(request);
            std::cout << response.dump(-1, ' ', false, nlohmann::json::error_handler_t::replace) << '\n' << std::flush;
        }
    } catch (const std::exception& e) {
        std::cerr << "fatal: " << e.what() << std::endl;
        return 1;
    }
    return 0;
}
