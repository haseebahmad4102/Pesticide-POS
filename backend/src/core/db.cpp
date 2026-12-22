#include "db.hpp"

#include <memory>

#include "errors.hpp"

namespace pos {
namespace {

struct StmtDeleter {
    void operator()(sqlite3_stmt* s) const { sqlite3_finalize(s); }
};
using Stmt = std::unique_ptr<sqlite3_stmt, StmtDeleter>;

[[noreturn]] void fail(sqlite3* db) {
    const std::string msg = sqlite3_errmsg(db);
    if (msg.find("UNIQUE constraint failed") != std::string::npos) throw AppError("duplicate", msg);
    if (msg.find("FOREIGN KEY constraint failed") != std::string::npos) throw AppError("in_use", msg);
    throw AppError("database", msg);
}

Stmt prepare(sqlite3* db, const std::string& sql, const std::vector<json>& args) {
    sqlite3_stmt* raw = nullptr;
    if (sqlite3_prepare_v2(db, sql.c_str(), -1, &raw, nullptr) != SQLITE_OK) fail(db);
    Stmt stmt(raw);
    if (sqlite3_bind_parameter_count(raw) != static_cast<int>(args.size()))
        throw AppError("database", "parameter count mismatch: " + sql);
    for (int i = 0; i < static_cast<int>(args.size()); ++i) {
        const json& a = args[i];
        int rc = SQLITE_OK;
        if (a.is_null()) {
            rc = sqlite3_bind_null(raw, i + 1);
        } else if (a.is_boolean()) {
            rc = sqlite3_bind_int(raw, i + 1, a.get<bool>() ? 1 : 0);
        } else if (a.is_number_integer() || a.is_number_unsigned()) {
            rc = sqlite3_bind_int64(raw, i + 1, a.get<std::int64_t>());
        } else if (a.is_number_float()) {
            rc = sqlite3_bind_double(raw, i + 1, a.get<double>());
        } else {
            const std::string s = a.is_string() ? a.get<std::string>() : a.dump();
            rc = sqlite3_bind_text(raw, i + 1, s.data(), static_cast<int>(s.size()), SQLITE_TRANSIENT);
        }
        if (rc != SQLITE_OK) fail(db);
    }
    return stmt;
}

json row_to_json(sqlite3_stmt* s) {
    json row = json::object();
    const int n = sqlite3_column_count(s);
    for (int i = 0; i < n; ++i) {
        const char* name = sqlite3_column_name(s, i);
        switch (sqlite3_column_type(s, i)) {
            case SQLITE_INTEGER: row[name] = static_cast<std::int64_t>(sqlite3_column_int64(s, i)); break;
            case SQLITE_FLOAT: row[name] = sqlite3_column_double(s, i); break;
            case SQLITE_NULL: row[name] = nullptr; break;
            default: {
                const auto* text = reinterpret_cast<const char*>(sqlite3_column_text(s, i));
                row[name] = std::string(text ? text : "", static_cast<size_t>(sqlite3_column_bytes(s, i)));
            }
        }
    }
    return row;
}

}  // namespace

Database::Database(const std::string& path, bool read_only) : path_(path) {
    const int flags = read_only ? SQLITE_OPEN_READONLY : SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE;
    if (sqlite3_open_v2(path.c_str(), &db_, flags, nullptr) != SQLITE_OK) {
        const std::string msg = db_ ? sqlite3_errmsg(db_) : "out of memory";
        sqlite3_close(db_);
        throw AppError("database", msg);
    }
    sqlite3_busy_timeout(db_, 5000);
    if (!read_only) script("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
}

Database::~Database() { sqlite3_close(db_); }

void Database::script(const std::string& sql) {
    if (sqlite3_exec(db_, sql.c_str(), nullptr, nullptr, nullptr) != SQLITE_OK) fail(db_);
}

int Database::exec(const std::string& sql, const std::vector<json>& args) {
    Stmt s = prepare(db_, sql, args);
    int rc;
    while ((rc = sqlite3_step(s.get())) == SQLITE_ROW) {
    }
    if (rc != SQLITE_DONE) fail(db_);
    return sqlite3_changes(db_);
}

std::int64_t Database::insert(const std::string& sql, const std::vector<json>& args) {
    exec(sql, args);
    return sqlite3_last_insert_rowid(db_);
}

json Database::query(const std::string& sql, const std::vector<json>& args) {
    Stmt s = prepare(db_, sql, args);
    json rows = json::array();
    int rc;
    while ((rc = sqlite3_step(s.get())) == SQLITE_ROW) rows.push_back(row_to_json(s.get()));
    if (rc != SQLITE_DONE) fail(db_);
    return rows;
}

json Database::one(const std::string& sql, const std::vector<json>& args) {
    json rows = query(sql, args);
    return rows.empty() ? json(nullptr) : rows[0];
}

json Database::scalar(const std::string& sql, const std::vector<json>& args) {
    const json row = one(sql, args);
    return row.is_null() ? json(nullptr) : row.begin().value();
}

}  // namespace pos
