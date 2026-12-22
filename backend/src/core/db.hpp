#pragma once
// Thin RAII wrapper over the SQLite C API. All user values are bound, never concatenated.
#include <cstdint>
#include <string>
#include <vector>

#include "json.hpp"
#include "sqlite3.h"

namespace pos {

using json = nlohmann::json;

class Database {
public:
    explicit Database(const std::string& path, bool read_only = false);
    ~Database();
    Database(const Database&) = delete;
    Database& operator=(const Database&) = delete;

    // Runs one or more statements without parameters.
    void script(const std::string& sql);
    // Runs a single statement; returns number of changed rows.
    int exec(const std::string& sql, const std::vector<json>& args = {});
    // Runs an INSERT and returns the new row id.
    std::int64_t insert(const std::string& sql, const std::vector<json>& args = {});
    // Returns an array of objects keyed by column name.
    json query(const std::string& sql, const std::vector<json>& args = {});
    // First row or null.
    json one(const std::string& sql, const std::vector<json>& args = {});
    // First column of first row, or null.
    json scalar(const std::string& sql, const std::vector<json>& args = {});

    sqlite3* handle() const { return db_; }
    const std::string& path() const { return path_; }

private:
    sqlite3* db_ = nullptr;
    std::string path_;
};

// BEGIN IMMEDIATE ... COMMIT, rolling back automatically if not committed.
class Transaction {
public:
    explicit Transaction(Database& db) : db_(db) { db_.script("BEGIN IMMEDIATE"); }
    ~Transaction() {
        if (!done_) sqlite3_exec(db_.handle(), "ROLLBACK", nullptr, nullptr, nullptr);
    }
    void commit() {
        db_.script("COMMIT");
        done_ = true;
    }

private:
    Database& db_;
    bool done_ = false;
};

}  // namespace pos
