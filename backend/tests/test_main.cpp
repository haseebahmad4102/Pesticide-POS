// End-to-end tests of the business rules through the same router the application uses.
#include <chrono>
#include <filesystem>
#include <iostream>
#include <string>

#include "app.hpp"
#include "core/crypto.hpp"
#include "services/escpos.hpp"

using pos::json;

namespace {

int failures = 0, checks = 0;

#define CHECK(cond)                                                                   \
    do {                                                                              \
        ++checks;                                                                     \
        if (!(cond)) {                                                                \
            ++failures;                                                               \
            std::cerr << "FAIL line " << __LINE__ << ": " << #cond << std::endl;      \
        }                                                                             \
    } while (0)

std::string token;

json call(pos::App& app, const std::string& method, json params = json::object()) {
    return app.handle({{"id", 1}, {"method", method}, {"token", token}, {"params", std::move(params)}});
}

json ok(pos::App& app, const std::string& method, json params = json::object()) {
    const json r = call(app, method, std::move(params));
    if (!r["ok"].get<bool>()) {
        ++failures;
        std::cerr << "FAIL " << method << ": " << r["error"].dump() << std::endl;
        throw std::runtime_error("unexpected error");
    }
    return r["result"];
}

std::string err(pos::App& app, const std::string& method, json params = json::object()) {
    const json r = call(app, method, std::move(params));
    return r["ok"].get<bool>() ? "(ok)" : r["error"]["code"].get<std::string>();
}

std::string day(pos::App& app, const std::string& modifier) {
    return app.db().scalar("SELECT date('now','localtime',?)", {modifier}).get<std::string>();
}

void login(pos::App& app, const std::string& user, const std::string& password) {
    token = "";
    token = ok(app, "auth.login", {{"username", user}, {"password", password}})["token"].get<std::string>();
}

double stock_of(pos::App& app, std::int64_t product) {
    return app.db().scalar("SELECT SUM(quantity) FROM batches WHERE product_id=?", {product}).get<double>();
}

void run(pos::App& app, const std::string& dir) {
    // Published test vectors.
    CHECK(pos::crypto::sha256_hex("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    CHECK(pos::crypto::pbkdf2_hex("password", "salt", 2) ==
          "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43");

    // ---- sign-in and forced password change
    CHECK(err(app, "products.list") == "not_signed_in");
    CHECK(err(app, "auth.verify", {{"username", "admin"}, {"password", "admin123"}}) == "unknown_method");
    CHECK(err(app, "auth.login", {{"username", "admin"}, {"password", "nope"}}) == "bad_credentials");
    login(app, "admin", "admin123");
    CHECK(err(app, "products.list") == "password_change_required");
    ok(app, "auth.changePassword", {{"old_password", "admin123"}, {"new_password", "secret99"}});

    // ---- sample data and Urdu round trip
    ok(app, "system.loadSampleData");
    CHECK(err(app, "system.loadSampleData") == "sample_not_empty");
    const json products = ok(app, "products.list");
    CHECK(products.size() == 10);
    CHECK(ok(app, "products.list", {{"limit", 3}}).size() == 3);
    CHECK(ok(app, "products.list", {{"search", "امیڈا"}}).size() == 1);
    CHECK(ok(app, "products.list", {{"search", "Glyphosate"}}).size() == 1);
    // LIKE wildcards are matched literally: only the names that really contain them.
    CHECK(ok(app, "products.list", {{"search", "%"}}).size() == 1);  // "Zinc Sulphate 33% 3kg"
    CHECK(ok(app, "products.list", {{"search", "_"}}).size() == 0);
    CHECK(ok(app, "products.byBarcode", {{"barcode", "8960000000011"}})["stock"].get<double>() == 40);
    const json alerts = ok(app, "alerts.get");
    CHECK(alerts["expired"].size() == 1);
    CHECK(alerts["expiring"].size() == 2);
    CHECK(!alerts["low_stock"].empty());

    // ---- a product with two batches, 18% tax
    const std::int64_t pid = ok(app, "products.save",
                                {{"name_en", "Test Spray"}, {"name_ur", "ٹیسٹ سپرے"}, {"selling_price", 10000},
                                 {"purchase_price", 6000}, {"tax_rate", 18}, {"reorder_level", 2},
                                 {"batch_no", "B-LATE"}, {"opening_qty", 10},
                                 {"expiry_date", day(app, "+2 years")}})["id"].get<std::int64_t>();
    ok(app, "products.save", {{"id", pid}, {"name_en", "Test Spray"}, {"selling_price", 10000},
                              {"purchase_price", 5000}, {"tax_rate", 18}, {"barcode", "TS1"}, {"batch_no", "B-SOON"},
                              {"opening_qty", 3}, {"expiry_date", day(app, "+2 months")}});

    // ---- billing: quote is side-effect free, FEFO picks the earliest expiry, totals add up
    const json cart = {{{"product_id", pid}, {"quantity", 5}, {"discount", 1000}}};
    const json quote = ok(app, "sales.quote", {{"items", cart}, {"bill_discount", 999}});
    CHECK(stock_of(app, pid) == 13);
    CHECK(quote["items"].size() == 2);
    CHECK(quote["items"][0]["batch_no"] == "B-SOON");
    CHECK(quote["gross"] == 50000);
    CHECK(quote["discount"] == 1999);
    CHECK(quote["taxable"] == 48001);
    CHECK(quote["total"].get<std::int64_t>() ==
          quote["taxable"].get<std::int64_t>() + quote["tax_total"].get<std::int64_t>());

    CHECK(err(app, "sales.create", {{"items", cart}, {"tendered", 100}}) == "tendered_too_low");
    CHECK(err(app, "sales.create", {{"items", cart}, {"payment_mode", "credit"}}) == "customer_required");
    CHECK(err(app, "sales.create", {{"items", {{{"product_id", pid}, {"quantity", 99}}}}}) == "insufficient_stock");
    CHECK(stock_of(app, pid) == 13);  // failed sales leave no trace

    const std::int64_t cid = ok(app, "customers.save", {{"name_ur", "علی"}, {"credit_limit", 100000}})["id"];
    const json sale = ok(app, "sales.create",
                         {{"items", cart}, {"bill_discount", 999}, {"customer_id", cid}, {"payment_mode", "credit"},
                          {"paid", 10000}});
    CHECK(sale["invoice_no"] == "INV-000001");
    const json full = ok(app, "sales.get", {{"invoice_no", "inv-000001"}});
    CHECK(full["total"] == quote["total"]);
    CHECK(stock_of(app, pid) == 8);
    const std::int64_t owed = full["total"].get<std::int64_t>() - 10000;
    CHECK(ok(app, "customers.ledger", {{"id", cid}})["balance"] == owed);
    CHECK(err(app, "sales.create", {{"items", {{{"product_id", pid}, {"quantity", 8}}}}, {"customer_id", cid},
                                    {"payment_mode", "credit"}}) == "credit_limit");

    // ---- expired stock cannot be sold
    const std::int64_t mz = ok(app, "products.byBarcode", {{"barcode", "8960000000066"}})["id"];
    CHECK(err(app, "sales.quote", {{"items", {{{"product_id", mz}, {"quantity", 13}}}}}) == "insufficient_stock");
    const std::int64_t expired = app.db().scalar("SELECT id FROM batches WHERE batch_no='MZ-F808'");
    CHECK(err(app, "sales.quote", {{"items", {{{"product_id", mz}, {"quantity", 1}, {"batch_id", expired}}}}}) ==
          "expired_batch");

    // ---- returns: partial then full, refunds exactly what was billed
    const std::int64_t sid = full["id"];
    const std::int64_t line0 = full["items"][0]["id"], line1 = full["items"][1]["id"];
    CHECK(err(app, "returns.create", {{"sale_id", sid}, {"refund_method", "cash"},
                                      {"items", {{{"sale_item_id", line0}, {"quantity", 1}}}}}) ==
          "cash_refund_not_allowed");
    const json cn = ok(app, "returns.create", {{"sale_id", sid}, {"items", {{{"sale_item_id", line0}, {"quantity", 1}}}}});
    CHECK(cn["credit_note_no"] == "CN-000001");
    CHECK(err(app, "returns.create", {{"sale_id", sid}, {"items", {{{"sale_item_id", line0}, {"quantity", 3}}}}}) ==
          "return_exceeds_sold");
    ok(app, "returns.create", {{"sale_id", sid}, {"items", {{{"sale_item_id", line0}, {"quantity", 2}},
                                                            {{"sale_item_id", line1}, {"quantity", 2}}}}});
    CHECK(stock_of(app, pid) == 13);
    CHECK(app.db().scalar("SELECT SUM(total) FROM sale_returns") == full["total"]);
    CHECK(app.db().scalar("SELECT SUM(tax_total) FROM sale_returns") == full["tax_total"]);
    CHECK(ok(app, "customers.ledger", {{"id", cid}})["balance"] == 0);
    CHECK(app.db().scalar("SELECT SUM(cash_refunded) FROM sale_returns") == 10000);

    // ---- tax inclusive pricing
    ok(app, "settings.save", {{"tax_inclusive", "1"}});
    const json inc = ok(app, "sales.quote", {{"items", {{{"product_id", pid}, {"quantity", 1}}}}});
    CHECK(inc["total"] == 10000);
    CHECK(inc["tax_total"] == 1525);
    ok(app, "settings.save", {{"tax_inclusive", "0"}});
    CHECK(err(app, "settings.save", {{"evil", "1"}}) == "invalid_input");

    // ---- drafts
    const std::int64_t draft = ok(app, "drafts.save", {{"label", "x"}, {"payload", {{"items", cart}}}})["id"];
    CHECK(ok(app, "drafts.list").size() == 1);
    ok(app, "sales.create", {{"items", cart}, {"draft_id", draft}});
    CHECK(ok(app, "drafts.list").empty());

    // ---- adjustment, purchase, supplier ledger
    const std::int64_t bid = app.db().scalar("SELECT id FROM batches WHERE batch_no='B-LATE'");
    CHECK(err(app, "inventory.adjust", {{"batch_id", bid}, {"quantity", -500}, {"reason", "x"}}) == "insufficient_stock");
    ok(app, "inventory.adjust", {{"batch_id", bid}, {"quantity", -1}, {"reason", "damaged"}});
    const std::int64_t sup = ok(app, "suppliers.save", {{"name_en", "Supp"}})["id"];
    const double before = stock_of(app, pid);
    const json pur = ok(app, "purchases.create",
                        {{"supplier_id", sup}, {"paid", 1000},
                         {"items", {{{"product_id", pid}, {"quantity", 4}, {"unit_cost", 7000}, {"tax_rate", 18},
                                     {"batch_no", "B-NEW"}, {"expiry_date", day(app, "+1 years")}}}}});
    CHECK(pur["total"] == 33040);
    CHECK(stock_of(app, pid) == before + 4);
    CHECK(ok(app, "suppliers.ledger", {{"id", sup}})["balance"] == 32040);
    CHECK(err(app, "suppliers.pay", {{"supplier_id", sup}, {"amount", 999999}}) == "payment_exceeds_balance");
    ok(app, "suppliers.pay", {{"supplier_id", sup}, {"amount", 32040}});
    CHECK(err(app, "products.delete", {{"id", pid}}) == "product_has_stock");

    // ---- leases: 5 day lease returned 3 days late
    const std::int64_t asset = app.db().scalar("SELECT id FROM lease_assets WHERE code='PWR-01'");
    CHECK(err(app, "leases.create", {{"asset_id", asset}, {"customer_id", cid}, {"quantity", 3},
                                     {"due_date", day(app, "+1 days")}}) == "asset_unavailable");
    const std::int64_t lease = ok(app, "leases.create",
                                  {{"asset_id", asset}, {"customer_id", cid}, {"start_date", day(app, "-8 days")},
                                   {"due_date", day(app, "-3 days")}, {"deposit", 500000}})["id"];
    CHECK(ok(app, "leases.list", {{"status", "overdue"}}).size() == 1);
    CHECK(ok(app, "alerts.get")["overdue_leases"].size() == 1);
    const json s = ok(app, "leases.quoteReturn", {{"id", lease}, {"damage_charge", 10000}});
    CHECK(s["days_charged"] == 8);
    CHECK(s["late_days"] == 3);
    CHECK(s["rent"] == 640000);
    CHECK(s["late_fee"] == 120000);
    CHECK(s["amount_due"] == 270000);
    ok(app, "leases.return", {{"id", lease}, {"damage_charge", 10000}, {"amount_collected", 200000}});
    CHECK(ok(app, "customers.ledger", {{"id", cid}})["balance"] == 70000);
    CHECK(err(app, "leases.return", {{"id", lease}}) == "lease_already_returned");
    CHECK(err(app, "customers.delete", {{"id", cid}}) == "balance_not_zero");
    ok(app, "customers.receivePayment", {{"customer_id", cid}, {"amount", 70000}});

    // ---- reports run and agree with the ledger
    const json from = {{"from", day(app, "-30 days")}, {"to", day(app, "+0 days")}};
    CHECK(ok(app, "reports.sales", from)["totals"]["invoices"] == 2);
    CHECK(ok(app, "reports.profit", from)["totals"]["lease_income"] == 770000);
    CHECK(!ok(app, "reports.stock")["rows"].empty());
    CHECK(!ok(app, "reports.expiry")["rows"].empty());
    CHECK(ok(app, "reports.gst", from)["totals"]["input_tax"] == 5040);
    CHECK(ok(app, "reports.khata")["rows"].empty());
    CHECK(ok(app, "dashboard.get")["last_days"].size() == 14);

    // ---- roles
    ok(app, "users.save", {{"username", "cash"}, {"role", "cashier"}, {"password", "cash123"}});
    const std::int64_t admin_id = app.db().scalar("SELECT id FROM users WHERE username='admin'");
    CHECK(err(app, "users.save", {{"id", admin_id}, {"username", "admin"}, {"role", "cashier"}}) == "cannot_modify_self");
    login(app, "cash", "cash123");
    ok(app, "auth.changePassword", {{"old_password", "cash123"}, {"new_password", "cash4567"}});
    CHECK(err(app, "users.list") == "forbidden");
    CHECK(err(app, "reports.profit") == "forbidden");
    CHECK(err(app, "products.save", {{"name_en", "x"}}) == "forbidden");
    CHECK(!ok(app, "products.list")[0].contains("purchase_price"));
    CHECK(err(app, "sales.quote", {{"items", {{{"product_id", pid}, {"quantity", 1}, {"discount", 5000}}}}}) ==
          "discount_limit");
    CHECK(ok(app, "sales.quote", {{"items", {{{"product_id", pid}, {"quantity", 1}, {"unit_price", 1}}}}})["gross"] ==
          10000);

    // ---- lockout after repeated failures
    for (int i = 0; i < 5; ++i) call(app, "auth.login", {{"username", "cash"}, {"password", "bad"}});
    CHECK(err(app, "auth.login", {{"username", "cash"}, {"password", "cash4567"}}) == "account_locked");

    // ---- backup and restore, including a non-ASCII file name
    login(app, "admin", "secret99");
    const std::string file = dir + "/بیک اپ.db";
    ok(app, "system.backup", {{"path", file}});
    ok(app, "customers.save", {{"name_en", "After backup"}});
    ok(app, "system.restore", {{"path", file}});
    CHECK(err(app, "customers.list") == "not_signed_in");
    login(app, "admin", "secret99");
    CHECK(ok(app, "customers.list", {{"search", "After backup"}}).empty());
    CHECK(!ok(app, "logs.list").empty());

    // ---- mobile sync: internal only, incremental export, phone actions applied once
    CHECK(err(app, "sync.export") == "unknown_method");
    const auto host = [&](const std::string& method, json params = json::object()) {
        const json r = app.handle({{"id", 1}, {"internal", true}, {"method", method}, {"params", std::move(params)}});
        if (!r["ok"].get<bool>()) std::cerr << method << " " << r["error"].dump() << std::endl;
        return r.value("result", json::object());
    };
    json batch = host("sync.export");
    CHECK(batch["full"] == true);
    CHECK(!batch["customers"].empty() && !batch["sales"].empty() && !batch["sales"][0]["items"].empty());
    CHECK(batch["more"] == false);
    host("sync.commit", batch["cursor"]);
    json again = host("sync.export");
    CHECK(again["full"] == false && again["customers"].empty() && again["sales"].empty() && again["ledger"].empty());

    const std::string db_id = batch["db_id"];
    const auto action = [&](const std::string& id, const std::string& type, json payload) {
        return host("sync.apply", {{"id", id}, {"type", type}, {"db_id", db_id}, {"payload", std::move(payload)}});
    };
    CHECK(action("a1", "new_customer", {{"name_ur", "موبائل گاہک"}, {"phone", "0300"}})["status"] == "applied");
    CHECK(action("a1", "new_customer", {{"name_ur", "موبائل گاہک"}})["status"] == "applied");
    CHECK(app.db().scalar("SELECT COUNT(*) FROM customers WHERE name_ur='موبائل گاہک'") == 1);
    CHECK(action("a2", "payment", {{"customer_action", "a1"}, {"amount", 500}})["error"] == "payment_exceeds_balance");
    const std::int64_t made = app.db().scalar("SELECT customer_id FROM sync_applied WHERE action_id='a1'");
    app.db().exec("INSERT INTO customer_ledger (customer_id,type,amount) VALUES (?,'opening',1000)", {made});
    CHECK(action("a3", "payment", {{"customer_id", made}, {"amount", 400}})["status"] == "applied");
    CHECK(action("a3", "payment", {{"customer_id", made}, {"amount", 400}})["status"] == "applied");
    CHECK(app.db().scalar("SELECT SUM(amount) FROM customer_ledger WHERE customer_id=?", {made}) == 600);
    CHECK(host("sync.apply", {{"id", "a4"}, {"type", "payment"}, {"db_id", "other"},
                              {"payload", {{"customer_id", made}, {"amount", 100}}}})["error"] == "data_changed");
    again = host("sync.export");
    CHECK(again["ledger"].size() == 2 && !again["customers"].empty());
    // A return on an uploaded invoice sends that invoice again.
    host("sync.commit", again["cursor"]);
    const json inv = app.db().one("SELECT i.id, i.sale_id FROM sale_items i WHERE i.sale_id NOT IN "
                                  "(SELECT sale_id FROM sale_returns) LIMIT 1");
    ok(app, "returns.create", {{"sale_id", inv["sale_id"]}, {"items", {{{"sale_item_id", inv["id"]}, {"quantity", 1}}}}});
    again = host("sync.export");
    CHECK(again["sales"].size() == 1 && again["sales"][0]["returned"].get<std::int64_t>() > 0);

    // ---- ESC/POS raster: one black and one white pixel row
    std::vector<std::uint8_t> bgra(16 * 2 * 4, 255);
    for (int x = 0; x < 16; ++x) bgra[x * 4] = bgra[x * 4 + 1] = bgra[x * 4 + 2] = 0;
    const auto job = pos::escpos::raster_job(bgra, 16, 2, false);
    CHECK(job[2] == 0x1D && job[3] == 0x76 && job[6] == 2 && job[8] == 2);
    CHECK(job[10] == 0xFF && job[11] == 0xFF && job[12] == 0 && job[13] == 0);
    CHECK(pos::escpos::base64_decode("aGVsbG8=").size() == 5);
}

}  // namespace

int main() {
    const auto stamp = std::chrono::steady_clock::now().time_since_epoch().count();
    const auto dir = std::filesystem::temp_directory_path() / ("pos-test-" + std::to_string(stamp));
    const std::u8string u8 = dir.u8string();
    const std::string path(u8.begin(), u8.end());
    try {
        pos::App app(path);
        run(app, path);
    } catch (const std::exception& e) {
        ++failures;
        std::cerr << "FAIL: " << e.what() << std::endl;
    }
    std::error_code ec;
    std::filesystem::remove_all(dir, ec);
    std::cout << checks << " checks, " << failures << " failures" << std::endl;
    return failures ? 1 : 0;
}
