#pragma once
#include <cstdint>
#include <string>
#include <vector>

namespace pos::escpos {

std::vector<std::uint8_t> base64_decode(const std::string& in);
// Converts a BGRA image into a complete ESC/POS print job.
std::vector<std::uint8_t> raster_job(const std::vector<std::uint8_t>& bgra, int width, int height, bool drawer);

}  // namespace pos::escpos
