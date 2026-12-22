cmake_minimum_required(VERSION 3.20)
project(pos_backend VERSION 1.0.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

# Embed the SQL files so the executable is self-contained.
function(embed_sql input output symbol)
  file(READ "${input}" content)
  file(CONFIGURE OUTPUT "${output}" CONTENT
"#pragma once\n// Generated from ${input} - do not edit.\nnamespace pos { inline const char* const ${symbol} = R\"SQL(@content@)SQL\"; }\n" @ONLY)
  set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${input}")
endfunction()

set(GENERATED "${CMAKE_CURRENT_BINARY_DIR}/generated")
embed_sql("${CMAKE_CURRENT_SOURCE_DIR}/../database/schema.sql" "${GENERATED}/schema_sql.hpp" kSchemaSql)
embed_sql("${CMAKE_CURRENT_SOURCE_DIR}/../database/sample_data.sql" "${GENERATED}/sample_sql.hpp" kSampleSql)

add_library(sqlite3 OBJECT third_party/sqlite/sqlite3.c)
target_include_directories(sqlite3 PUBLIC third_party/sqlite)
target_compile_definitions(sqlite3 PRIVATE SQLITE_THREADSAFE=1 SQLITE_DQS=0 SQLITE_OMIT_LOAD_EXTENSION)

add_library(pos_core OBJECT
  src/app.cpp
  src/core/db.cpp
  src/core/crypto.cpp
  src/services/auth.cpp
  src/services/products.cpp
  src/services/inventory.cpp
  src/services/parties.cpp
  src/services/purchases.cpp
  src/services/sales.cpp
  src/services/returns.cpp
  src/services/leases.cpp
  src/services/reports.cpp
  src/services/system.cpp
  src/services/printing.cpp
  src/services/sync.cpp)
target_include_directories(pos_core PUBLIC src src/core third_party/nlohmann "${GENERATED}")
target_link_libraries(pos_core PUBLIC sqlite3)
if(WIN32)
  target_link_libraries(pos_core PUBLIC winspool ws2_32 shell32)
  target_compile_definitions(pos_core PUBLIC NOMINMAX WIN32_LEAN_AND_MEAN UNICODE _UNICODE)
endif()
# std::filesystem::u8path is deprecated in C++20 but is the portable way to pass UTF-8 paths.
target_compile_definitions(pos_core PUBLIC _LIBCPP_DISABLE_DEPRECATION_WARNINGS _SILENCE_CXX20_U8PATH_DEPRECATION_WARNING)
if(MSVC)
  target_compile_options(pos_core PUBLIC /W4 /utf-8)
else()
  target_compile_options(pos_core PRIVATE -Wall -Wextra)
endif()

add_executable(pos-backend src/main.cpp)
target_link_libraries(pos-backend PRIVATE pos_core sqlite3)

add_executable(pos-tests tests/test_main.cpp)
target_link_libraries(pos-tests PRIVATE pos_core sqlite3)

if(MINGW OR CMAKE_CXX_COMPILER_ID STREQUAL "Clang")
  target_link_options(pos-backend PRIVATE -static)
  target_link_options(pos-tests PRIVATE -static)
endif()

enable_testing()
add_test(NAME backend COMMAND pos-tests)
