// Shop settings, backup / restore and sample data.
#include <algorithm>
#include <filesystem>
#include <set>
#include <vector>

#include "../app.hpp"
#include "sample_sql.hpp"

namespace pos {
namespace {

namespace fs = std::filesystem;

// Writes a consistent copy of the live database (safe while the application is running).
void backup_to(Database& db, const std::string& path) {
    const fs::path target = fs::u8path(path);
    const fs::path temp = fs::u8path(path + ".part");
    std::error_code ec;
    fs::remove(temp, ec);
    db.exec("VACUUM INTO ?", {path + ".part"});
    fs::remove(target, ec);
    fs::rename(temp, target);
}

// One automatic backup per day; the newest 14 are kept.
void auto_backup(App& app) {
    try {
        const fs::path dir = fs::u8path(app.data_dir() + "/backups");
        fs::create_directories(dir);
        const std::string path = app.data_dir() + "/backups/auto-" + today(app.db()) + ".db";
        if (!fs::exists(fs::u8path(path))) backup_to(app.db(), path);
        std::vector<fs::path> old;
        for (const auto& e : fs::directory_iterator(dir))
            if (e.path().filename().u8string().rfind(u8"auto-", 0) == 0) old.push_back(e.path());
        std::sort(old.begin(), old.end());
        for (size_t i = 0; i + 14 < old.size(); ++i) fs::remove(old[i]);
    } catch (const std::exception&) {
        // A failed automatic backup must never stop the shop from opening.
    }
}

const std::set<std::string> kSettingKeys = {
    "shop_name_en", "shop_name_ur", "shop_address_en", "shop_address_ur", "shop_phone", "shop_ntn", "shop_strn",
    "currency_symbol", "tax_inclusive", "cashier_max_discount_percent", "expiry_alert_days", "invoice_footer_en",
    "invoice_footer_ur", "invoice_language", "printer_mode", "receipt_printer", "a4_printer", "receipt_width_mm",
    "network_printer_host", "network_printer_port", "open_cash_drawer", "auto_print_receipt"};

}  // namespace

void register_system(App& app) {
    auto_backup(app);

    // Public: the sign-in screen needs the shop name before anyone is signed in.
    app.route("system.info", "public", [&app](Context& ctx, const json&) -> json {
        return {{"version", "1.1.0"},
                {"data_dir", app.data_dir()},
                {"shop_name_en", setting(ctx.db, "shop_name_en")},
                {"shop_name_ur", setting(ctx.db, "shop_name_ur")}};
    });

    app.route("settings.get", "", [](Context& ctx, const json&) -> json {
        json out = json::object();
        for (const auto& row : ctx.db.query("SELECT key, value FROM settings"))
            out[row["key"].get<std::string>()] = row["value"];
        return out;
    });

    app.route("settings.save", "settings", [](Context& ctx, const json& p) -> json {
        Transaction tx(ctx.db);
        for (const auto& [key, value] : p.items()) {
            if (!kSettingKeys.count(key) || !value.is_string()) throw AppError("invalid_input", key);
            ctx.db.exec("INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                        {key, value});
        }
        ctx.log("settings_saved");
        tx.commit();
        return json::object();
    });

    app.route("system.loadSampleData", "settings", [](Context& ctx, const json&) -> json {
        if (ctx.db.scalar("SELECT COUNT(*) FROM products").get<int>() > 0) throw AppError("sample_not_empty");
        Transaction tx(ctx.db);
        ctx.db.script(kSampleSql);
        ctx.log("sample_data_loaded");
        tx.commit();
        return json::object();
    });

    app.route("system.backup", "backup", [](Context& ctx, const json& p) -> json {
        const std::string path = required(p, "path");
        if (fs::u8path(path) == fs::u8path(ctx.db.path())) throw AppError("invalid_input", "path");
        try {
            backup_to(ctx.db, path);
        } catch (const fs::filesystem_error& e) {
            throw AppError("backup_failed", e.what());
        }
        ctx.log("backup_created", path);
        return {{"path", path}};
    });

    app.route("system.restore", "restore", [&app](Context& ctx, const json& p) -> json {
        const std::string path = required(p, "path");
        if (!fs::exists(fs::u8path(path))) throw AppError("not_found", "backup file");
        // Safety copy of the current data before it is replaced.
        const std::string safety =
            app.data_dir() + "/backups/before-restore-" +
            ctx.db.scalar("SELECT strftime('%Y%m%d-%H%M%S','now','localtime')").get<std::string>() + ".db";
        fs::create_directories(fs::u8path(app.data_dir() + "/backups"));
        backup_to(ctx.db, safety);
        app.restore_from(path);
        app.db().exec("INSERT INTO activity_logs (username, action, detail) VALUES (?,'backup_restored',?)",
                      {ctx.user.username, path});
        return {{"safety_copy", safety}};
    });
}

}  // namespace pos
