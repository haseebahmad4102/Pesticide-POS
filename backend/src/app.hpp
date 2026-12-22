#pragma once
// Application container: owns the database, sessions and the method router.
// The router is transport independent; main.cpp exposes it over stdin/stdout today,
// and an HTTP adapter can reuse it for multi-branch or mobile clients.
#include <functional>
#include <map>
#include <memory>
#include <string>

#include "core/db.hpp"
#include "core/errors.hpp"
#include "core/params.hpp"

namespace pos {

struct User {
    std::int64_t id = 0;
    std::string username;
    std::string full_name;
    std::string role;
    bool must_change_password = false;
};

struct Context {
    Database& db;
    const User& user;
    // Writes to the activity log.
    void log(const std::string& action, const std::string& detail = "") const;
};

class App {
public:
    explicit App(const std::string& data_dir);

    // Handles one request object and always returns a response object.
    json handle(const json& request);

    Database& db() { return *db_; }
    const std::string& data_dir() const { return data_dir_; }

    using Handler = std::function<json(Context&, const json&)>;
    // permission "" = any signed-in user; "public" = no sign-in needed;
    // "internal" = only the host process (request carries "internal": true), never the UI.
    void route(const std::string& method, const std::string& permission, Handler handler);

    void restore_from(const std::string& backup_path);

private:
    json dispatch(const std::string& method, const std::string& token, const json& params, bool internal);
    void open_database();

    struct Route {
        std::string permission;
        Handler handler;
    };
    std::string data_dir_;
    std::unique_ptr<Database> db_;
    std::map<std::string, Route> routes_;
    std::map<std::string, std::int64_t> sessions_;  // token -> user id
};

bool role_has(const std::string& role, const std::string& permission);
json permissions_of(const std::string& role);

// Service registration (one per module).
void register_auth(App& app);
void register_products(App& app);
void register_inventory(App& app);
void register_parties(App& app);  // customers and suppliers
void register_purchases(App& app);
void register_sales(App& app);
void register_returns(App& app);
void register_leases(App& app);
void register_reports(App& app);
void register_system(App& app);
void register_printing(App& app);
void register_sync(App& app);

// Shared helpers.
std::string next_number(Database& db, const std::string& counter, const std::string& prefix);
std::string setting(Database& db, const std::string& key, const std::string& def = "");
std::string today(Database& db);
std::int64_t customer_balance(Database& db, std::int64_t customer_id);
std::int64_t supplier_balance(Database& db, std::int64_t supplier_id);
void move_stock(Context& ctx, std::int64_t batch_id, double quantity, const std::string& type,
                std::int64_t ref_id, const std::string& reason = "");
// Creates the batch or adds to an existing one with the same number; returns batch id.
std::int64_t receive_batch(Context& ctx, std::int64_t product_id, const std::string& batch_no,
                           const std::string& mfg, const std::string& expiry, std::int64_t cost,
                           double quantity, const std::string& type, std::int64_t ref_id);

}  // namespace pos
