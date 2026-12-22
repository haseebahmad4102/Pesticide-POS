// ESC/POS thermal printing.
// Thermal printers have no Nastaleeq font, so the receipt is rendered by the UI as an
// image and printed here as a raster bitmap (GS v 0). This makes Urdu print correctly
// on any ESC/POS printer.
#include <algorithm>
#include <cstdlib>
#include <vector>

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <winspool.h>
#endif

#include "../app.hpp"
#include "escpos.hpp"

namespace pos {

namespace escpos {

std::vector<std::uint8_t> base64_decode(const std::string& in) {
    std::vector<std::uint8_t> out;
    out.reserve(in.size() * 3 / 4);
    std::uint32_t acc = 0;
    int bits = 0;
    for (const char c : in) {
        int v;
        if (c >= 'A' && c <= 'Z') v = c - 'A';
        else if (c >= 'a' && c <= 'z') v = c - 'a' + 26;
        else if (c >= '0' && c <= '9') v = c - '0' + 52;
        else if (c == '+') v = 62;
        else if (c == '/') v = 63;
        else if (c == '=') break;
        else throw AppError("invalid_input", "base64");
        acc = ((acc << 6) | static_cast<std::uint32_t>(v)) & 0xffffff;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push_back(static_cast<std::uint8_t>((acc >> bits) & 0xff));
        }
    }
    return out;
}

std::vector<std::uint8_t> raster_job(const std::vector<std::uint8_t>& bgra, int width, int height, bool drawer) {
    const int row_bytes = (width + 7) / 8;
    std::vector<std::uint8_t> job = {0x1B, 0x40};  // initialise
    // Sent in bands so printers with small buffers can keep up.
    for (int top = 0; top < height; top += 128) {
        const int rows = std::min(128, height - top);
        job.insert(job.end(), {0x1D, 0x76, 0x30, 0x00, static_cast<std::uint8_t>(row_bytes & 0xff),
                               static_cast<std::uint8_t>(row_bytes >> 8), static_cast<std::uint8_t>(rows & 0xff),
                               static_cast<std::uint8_t>(rows >> 8)});
        for (int y = top; y < top + rows; ++y) {
            for (int xb = 0; xb < row_bytes; ++xb) {
                std::uint8_t byte = 0;
                for (int bit = 0; bit < 8; ++bit) {
                    const int x = xb * 8 + bit;
                    if (x >= width) continue;
                    const std::uint8_t* px = &bgra[(static_cast<size_t>(y) * width + x) * 4];
                    const int alpha = px[3];
                    int lum = (px[2] * 299 + px[1] * 587 + px[0] * 114) / 1000;
                    lum = (lum * alpha + 255 * (255 - alpha)) / 255;  // composite on white paper
                    if (lum < 160) byte |= static_cast<std::uint8_t>(0x80 >> bit);
                }
                job.push_back(byte);
            }
        }
    }
    job.insert(job.end(), {0x1B, 0x64, 0x04, 0x1D, 0x56, 0x01});    // feed 4 lines, partial cut
    if (drawer) job.insert(job.end(), {0x1B, 0x70, 0x00, 0x19, 0xFA});  // cash drawer pulse
    return job;
}

}  // namespace escpos

namespace {

#ifdef _WIN32
std::wstring widen(const std::string& s) {
    if (s.empty()) return L"";
    const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    std::wstring out(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n);
    return out;
}

// Sends raw bytes to an installed Windows printer, bypassing the driver's rendering.
void send_spooler(const std::string& printer, const std::vector<std::uint8_t>& data) {
    std::wstring name = widen(printer);
    HANDLE h = nullptr;
    if (!OpenPrinterW(name.data(), &h, nullptr)) throw AppError("printer_error", printer);
    wchar_t doc[] = L"POS Receipt";
    wchar_t type[] = L"RAW";
    DOC_INFO_1W info{doc, nullptr, type};
    bool ok = StartDocPrinterW(h, 1, reinterpret_cast<LPBYTE>(&info)) != 0;
    if (ok) {
        DWORD written = 0;
        ok = StartPagePrinter(h) && WritePrinter(h, const_cast<std::uint8_t*>(data.data()),
                                                 static_cast<DWORD>(data.size()), &written) &&
             written == data.size();
        EndPagePrinter(h);
        EndDocPrinter(h);
    }
    ClosePrinter(h);
    if (!ok) throw AppError("printer_error", printer);
}

// Raw TCP (port 9100) for network thermal printers.
void send_network(const std::string& host, const std::string& port, const std::vector<std::uint8_t>& data) {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) throw AppError("printer_error", host);
    addrinfo hints{}, *list = nullptr;
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    bool ok = false;
    if (getaddrinfo(host.c_str(), port.c_str(), &hints, &list) == 0) {
        for (addrinfo* a = list; a && !ok; a = a->ai_next) {
            const SOCKET s = socket(a->ai_family, a->ai_socktype, a->ai_protocol);
            if (s == INVALID_SOCKET) continue;
            // Non-blocking connect so an unplugged printer cannot freeze billing.
            u_long mode = 1;
            ioctlsocket(s, FIONBIO, &mode);
            connect(s, a->ai_addr, static_cast<int>(a->ai_addrlen));
            fd_set wr;
            FD_ZERO(&wr);
            FD_SET(s, &wr);
            timeval tv{4, 0};
            if (select(0, nullptr, &wr, nullptr, &tv) == 1) {
                mode = 0;
                ioctlsocket(s, FIONBIO, &mode);
                DWORD timeout = 8000;
                setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&timeout), sizeof(timeout));
                size_t sent = 0;
                while (sent < data.size()) {
                    const int n = send(s, reinterpret_cast<const char*>(data.data()) + sent,
                                       static_cast<int>(data.size() - sent), 0);
                    if (n <= 0) break;
                    sent += static_cast<size_t>(n);
                }
                ok = sent == data.size();
                shutdown(s, SD_SEND);
            }
            closesocket(s);
        }
        freeaddrinfo(list);
    }
    WSACleanup();
    if (!ok) throw AppError("printer_error", host);
}
#endif

}  // namespace

void register_printing(App& app) {
    // The destination always comes from saved settings, never from the request.
    app.route("printing.raster", "", [](Context& ctx, const json& p) -> json {
        const auto width = integer(p, "width");
        const auto height = integer(p, "height");
        if (width < 8 || width > 832 || height < 1 || height > 8000) throw AppError("invalid_input", "size");
        const auto pixels = escpos::base64_decode(str(p, "bgra"));
        if (pixels.size() != static_cast<size_t>(width * height * 4)) throw AppError("invalid_input", "bgra");
        const auto job = escpos::raster_job(pixels, static_cast<int>(width), static_cast<int>(height),
                                            flag(p, "drawer") && setting(ctx.db, "open_cash_drawer") == "1");
#ifdef _WIN32
        const std::string mode = setting(ctx.db, "printer_mode");
        if (mode == "escpos_network") {
            const std::string host = setting(ctx.db, "network_printer_host");
            if (host.empty()) throw AppError("printer_not_set");
            send_network(host, setting(ctx.db, "network_printer_port", "9100"), job);
        } else {
            const std::string printer = setting(ctx.db, "receipt_printer");
            if (printer.empty()) throw AppError("printer_not_set");
            send_spooler(printer, job);
        }
#else
        throw AppError("printer_error", "unsupported platform");
#endif
        return {{"bytes", job.size()}};
    });
}

}  // namespace pos
