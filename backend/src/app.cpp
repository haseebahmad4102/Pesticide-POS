#include "app.hpp"

#include <filesystem>
#include <set>

#include "schema_sql.hpp"

namespace pos {
namespace {

// Permission table: the single source of truth for what each role may do.
const std::map<std::string, std::set<std::string>>& role_table() {
    static const std::map<std::string, std::set<std::string>> table = {
        {"manager",
         {"dashboard", "products.view", "products.edit", "sales", "sales.discount", "returns", "inventory.view",
          "inventory.adjust", "customers", "suppliers", "purchases", "leases", "reports", "logs", "backup"}},
        {"cashier", {"dashboard", "products.view", "sales", "returns", "inventory.view", "customers", "leases"}},
        {"inventory",
         {"dashboard", "products.view", "products.edit", "inventory.view", "inventory.adjust", "suppliers",
          "purchases"}},
    };
    return table;
}

const char* const kAllPermissions[] = {
    "dashboard", "products.view", "products.edit", "sales", "sales.discount", "returns", "inventory.view",
    "inventory.adjust", "customers", "suppliers", "purchases", "leases", "reports", "users", "logs",
    "settings", "backup", "restore"};

}  // namespace

bool role_has(const std::string& role, const std::string& permission) {
    if (role == "admin") return true;
    const auto it = role_table().find(role);
    return it != role_table().end() && it->second.count(permission) > 0;
}

json permissions_of(const std::string& role) {
    json out = json::array();
    for (const char* p : kAllPermissions)
        if (role_has(role, p)) out.push_back(p);
    return out;
}

void Context::log(const std::string& action, const std::string& detail) const {
    db.exec("INSERT INTO activity_logs (user_id, username, action, detail) VALUES (?,?,?,?)",
            {user.id ? json(user.id) : json(nullptr), user.username, action, detail});
}

App::App(const std::string& data_dir) : data_dir_(data_dir) {
    std::filesystem::create_directories(std::filesystem::u8path(data_dir_));
    open_database();
    register_auth(*this);
    register_products(*this);
    register_inventory(*this);
    register_parties(*this);
    register_purchases(*this);
    register_sales(*this);
    register_returns(*this);
    register_leases(*this);
    register_reports(*this);
    register_system(*this);
    register_printing(*this);
    register_sync(*this);
}

void App::open_database() {
    db_ = std::make_unique<Database>(data_dir_ + "/pos.db");
    db_->script(kSchemaSql);
    db_->script("PRAGMA user_version = 1");
}

void App::restore_from(const std::string& backup_path) {
    std::unique_ptr<Database> source;
    try {
        source = std::make_unique<Database>(backup_path, true);
        const json check = source->scalar("PRAGMA integrity_check");
        if (!check.is_string() || check.get<std::string>() != "ok") throw AppError("backup_invalid");
        const json tables = source->scalar(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN "
            "('users','products','batches','sales','customers','settings','leases')");
        if (tables.get<int>() != 7) throw AppError("backup_invalid");
        if (source->scalar("SELECT COUNT(*) FROM users WHERE role='admin' AND active=1").get<int>() == 0)
            throw AppError("backup_invalid");
    } catch (const AppError&) {
        throw AppError("backup_invalid");
    }

    sqlite3_backup* job = sqlite3_backup_init(db_->handle(), "main", source->handle(), "main");
    if (!job) throw AppError("database", sqlite3_errmsg(db_->handle()));
    sqlite3_backup_step(job, -1);
    if (sqlite3_backup_finish(job) != SQLITE_OK) throw AppError("database", sqlite3_errmsg(db_->handle()));
    db_->script("PRAGMA journal_mode = WAL");
    db_->script(kSchemaSql);
    db_->script("DELETE FROM sync_state");  // upload everything again under a new database id
    sessions_.clear();  // users may differ in the restored data
}

void App::route(const std::string& method, const std::string& permission, Handler handler) {
    routes_[method] = Route{permission, std::move(handler)};
}

json App::dispatch(const std::string& method, const std::string& token, const json& params, bool internal) {
    // Session methods are handled here because they change the session table.
    if (method == "auth.login") {
        Context anon{*db_, User{}};
        const json result = routes_.at("auth.verify").handler(anon, params);
        const std::string fresh = result.at("token").get<std::string>();
        sessions_[fresh] = result.at("user").at("id").get<std::int64_t>();
        return result;
    }
    if (method == "auth.logout") {
        sessions_.erase(token);
        return json::object();
    }

    const auto it = routes_.find(method);
    if (it == routes_.end() || method == "auth.verify") throw AppError("unknown_method", method);
    const Route& r = it->second;

    User user;
    if (r.permission == "internal") {
        if (!internal) throw AppError("unknown_method", method);
        user.username = "mobile";
    } else if (r.permission != "public") {
        const auto s = sessions_.find(token);
        if (s == sessions_.end()) throw AppError("not_signed_in");
        // Re-read on every call so deactivation and role changes apply immediately.
        const json row = db_->one(
            "SELECT id, username, full_name, role, must_change_password FROM users WHERE id=? AND active=1",
            {s->second});
        if (row.is_null()) throw AppError("not_signed_in");
        user.id = row["id"].get<std::int64_t>();
        user.username = row["username"].get<std::string>();
        user.full_name = row["full_name"].get<std::string>();
        user.role = row["role"].get<std::string>();
        user.must_change_password = row["must_change_password"].get<int>() != 0;
        if (user.must_change_password && method != "auth.changePassword" && method != "auth.me")
            throw AppError("password_change_required");
        if (!r.permission.empty() && !role_has(user.role, r.permission)) throw AppError("forbidden");
    }
    Context ctx{*db_, user};
    return r.handler(ctx, params);
}

json App::handle(const json& request) {
    json response = {{"id", request.is_object() && request.contains("id") ? request["id"] : json(nullptr)}};
    try {
        if (!request.is_object()) throw AppError("invalid_input");
        const json params = request.value("params", json::object());
        if (!params.is_object()) throw AppError("invalid_input", "params");
        response["result"] = dispatch(str(request, "method"), str(request, "token"), params, flag(request, "internal"));
        response["ok"] = true;
    } catch (const AppError& e) {
        response["ok"] = false;
        response["error"] = {{"code", e.code()}, {"detail", e.detail()}};
    } catch (const std::exception& e) {
        response["ok"] = false;
        response["error"] = {{"code", "internal"}, {"detail", e.what()}};
    }
    return response;
}

std::string next_number(Database& db, const std::string& counter, const std::string& prefix) {
    db.exec("INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1",
            {counter});
    std::string n = std::to_string(db.scalar("SELECT value FROM counters WHERE name=?", {counter}).get<std::int64_t>());
    if (n.size() < 6) n.insert(0, 6 - n.size(), '0');
    return prefix + "-" + n;
}

std::string setting(Database& db, const std::string& key, const std::string& def) {
    const json v = db.scalar("SELECT value FROM settings WHERE key=?", {key});
    return v.is_string() ? v.get<std::string>() : def;
}

std::string today(Database& db) { return db.scalar("SELECT date('now','localtime')").get<std::string>(); }

std::int64_t customer_balance(Database& db, std::int64_t customer_id) {
    return db.scalar("SELECT COALESCE(SUM(amount),0) FROM customer_ledger WHERE customer_id=?", {customer_id})
        .get<std::int64_t>();
}

std::int64_t supplier_balance(Database& db, std::int64_t supplier_id) {
    return db.scalar("SELECT COALESCE(SUM(amount),0) FROM supplier_ledger WHERE supplier_id=?", {supplier_id})
        .get<std::int64_t>();
}

void move_stock(Context& ctx, std::int64_t batch_id, double quantity, const std::string& type,
                std::int64_t ref_id, const std::string& reason) {
    const json batch = ctx.db.one(
        "SELECT b.product_id, b.quantity, p.name_en FROM batches b JOIN products p ON p.id=b.product_id WHERE b.id=?",
        {batch_id});
    if (batch.is_null()) throw AppError("not_found", "batch");
    const double after = round3(batch["quantity"].get<double>() + quantity);
    if (after < 0) throw AppError("insufficient_stock", batch["name_en"].get<std::string>());
    ctx.db.exec("UPDATE batches SET quantity=? WHERE id=?", {after, batch_id});
    ctx.db.exec(
        "INSERT INTO stock_movements (batch_id, product_id, quantity, type, ref_id, reason, user_id) "
        "VALUES (?,?,?,?,?,?,?)",
        {batch_id, batch["product_id"], round3(quantity), type, ref_id ? json(ref_id) : json(nullptr), reason,
         ctx.user.id});
}

std::int64_t receive_batch(Context& ctx, std::int64_t product_id, const std::string& batch_no,
                           const std::string& mfg, const std::string& expiry, std::int64_t cost,
                           double quantity, const std::string& type, std::int64_t ref_id) {
    if (!(quantity > 0)) throw AppError("invalid_quantity");
    if (!mfg.empty() && !expiry.empty() && expiry < mfg) throw AppError("expiry_before_mfg", batch_no);
    const json existing =
        ctx.db.one("SELECT id, expiry_date, quantity, purchase_price FROM batches WHERE product_id=? AND batch_no=? AND branch_id=1",
                   {product_id, batch_no});
    std::int64_t batch_id;
    if (existing.is_null()) {
        batch_id = ctx.db.insert(
            "INSERT INTO batches (product_id, batch_no, mfg_date, expiry_date, purchase_price, quantity) "
            "VALUES (?,?,?,?,?,0)",
            {product_id, batch_no, mfg, expiry, cost});
    } else {
        batch_id = existing["id"].get<std::int64_t>();
        const std::string old = existing["expiry_date"].get<std::string>();
        if (!old.empty() && !expiry.empty() && old != expiry) throw AppError("batch_expiry_mismatch", batch_no);
        // Weighted average cost keeps stock valuation and profit correct.
        const double have = existing["quantity"].get<double>();
        const std::int64_t avg = std::llround(
            (have * existing["purchase_price"].get<double>() + quantity * static_cast<double>(cost)) / (have + quantity));
        ctx.db.exec(
            "UPDATE batches SET purchase_price=?, expiry_date=CASE WHEN expiry_date='' THEN ? ELSE expiry_date END, "
            "mfg_date=CASE WHEN mfg_date='' THEN ? ELSE mfg_date END WHERE id=?",
            {avg, expiry, mfg, batch_id});
    }
    move_stock(ctx, batch_id, quantity, type, ref_id);
    return batch_id;
}

}  // namespace pos
