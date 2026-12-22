// Cloud sync for the mobile web app. The shop PC is the master copy:
//  - `sync.export` / `sync.commit` hand out what changed since the last successful upload.
//  - `sync.apply` applies an action made on the phone exactly once.
// These methods are "internal": only the desktop process can call them, never the UI.
// The network transport is in electron/cloud.cjs.
#include "../app.hpp"
#include "../core/crypto.hpp"

namespace pos {
namespace {

constexpr int kBatch = 200;
constexpr int kSalesDays = 90;  // how much sales history the phone gets

std::string state(Database& db, const std::string& key, const std::string& def = "") {
    const json v = db.scalar("SELECT value FROM sync_state WHERE key=?", {key});
    return v.is_string() ? v.get<std::string>() : def;
}

void set_state(Database& db, const std::string& key, const std::string& value) {
    db.exec("INSERT INTO sync_state (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            {key, value});
}

// Identifies this database. A new one is made after a restore, so phone actions that were
// created against different data (and its customer numbers) are never applied.
std::string database_id(Database& db) {
    std::string id = state(db, "db_id");
    if (id.empty()) {
        id = crypto::random_hex(8);
        set_state(db, "db_id", id);
    }
    return id;
}

std::int64_t cursor(Database& db, const std::string& key) { return std::atoll(state(db, key, "0").c_str()); }

json export_changes(Context& ctx) {
    Database& db = ctx.db;
    Transaction tx(db);
    const std::string db_id = database_id(db);
    const bool full = state(db, "initialised") != "1";
    const std::int64_t ledger_from = full ? 0 : cursor(db, "ledger");
    const std::int64_t sale_from = full ? 0 : cursor(db, "sale");
    const std::int64_t return_from = full ? 0 : cursor(db, "return");

    json out = {{"db_id", db_id}, {"full", full}};
    out["shop"] = {{"name_en", setting(db, "shop_name_en")}, {"name_ur", setting(db, "shop_name_ur")},
                   {"currency", setting(db, "currency_symbol", "Rs")}};
    // Sales older than this are removed from the cloud copy.
    out["keep_sales_from"] = db.scalar("SELECT date('now','localtime',?)", {"-" + std::to_string(kSalesDays) + " days"});

    const json customers = db.query(
        "SELECT c.id, c.name_en, c.name_ur, c.phone, c.address, c.active, "
        "COALESCE((SELECT SUM(amount) FROM customer_ledger l WHERE l.customer_id=c.id),0) AS balance "
        "FROM customers c ORDER BY c.id");
    const std::string hash = crypto::sha256_hex(customers.dump());
    // The whole customer list is sent only when something in it changed.
    out["customers"] = (full || hash != state(db, "customers_hash")) ? customers : json::array();

    out["ledger"] = db.query(
        "SELECT l.id, l.customer_id, l.type, l.amount, l.note, l.created_at, "
        "COALESCE(s.invoice_no, r.credit_note_no, ls.lease_no, '') AS ref FROM customer_ledger l "
        "LEFT JOIN sales s ON l.type='sale' AND s.id=l.ref_id "
        "LEFT JOIN sale_returns r ON l.type='return' AND r.id=l.ref_id "
        "LEFT JOIN leases ls ON l.type='lease' AND ls.id=l.ref_id "
        "WHERE l.id>? ORDER BY l.id LIMIT ?",
        {ledger_from, kBatch});

    const std::string select =
        "SELECT s.id, s.invoice_no, s.customer_id, s.customer_name, s.payment_mode, s.total, s.paid, s.created_at, "
        "COALESCE((SELECT SUM(total) FROM sale_returns r WHERE r.sale_id=s.id),0) AS returned FROM sales s ";
    const std::string window = "-" + std::to_string(kSalesDays) + " days";
    json sales = db.query(select + "WHERE s.id>? AND date(s.created_at)>=date('now','localtime',?) ORDER BY s.id LIMIT ?",
                          {sale_from, window, kBatch});
    const std::int64_t sale_to = sales.empty() ? sale_from : sales.back()["id"].get<std::int64_t>();
    const json new_returns = db.query("SELECT id, sale_id FROM sale_returns WHERE id>? ORDER BY id LIMIT ?",
                                      {return_from, kBatch});
    // Invoices already uploaded whose returned amount has changed.
    for (const json& r : new_returns) {
        const auto sale_id = r["sale_id"].get<std::int64_t>();
        if (sale_id > sale_from) continue;
        bool present = false;
        for (const json& s : sales) present = present || s["id"] == sale_id;
        if (present) continue;
        const json row = db.one(select + "WHERE s.id=? AND date(s.created_at)>=date('now','localtime',?)",
                                {sale_id, window});
        if (!row.is_null()) sales.push_back(row);
    }
    for (json& s : sales) {
        s["items"] = db.query(
            "SELECT p.name_en, p.name_ur, i.quantity, i.unit_price, i.total FROM sale_items i "
            "JOIN products p ON p.id=i.product_id WHERE i.sale_id=? ORDER BY i.id",
            {s["id"]});
    }

    const std::int64_t ledger_to = out["ledger"].empty() ? ledger_from : out["ledger"].back()["id"].get<std::int64_t>();
    const std::int64_t return_to = new_returns.empty() ? return_from : new_returns.back()["id"].get<std::int64_t>();
    out["more"] = out["ledger"].size() == kBatch || new_returns.size() == kBatch ||
                  db.scalar("SELECT COUNT(*) FROM sales WHERE id>? AND date(created_at)>=date('now','localtime',?)",
                            {sale_to, window})
                          .get<std::int64_t>() > 0;
    out["sales"] = std::move(sales);
    out["cursor"] = {{"db_id", db_id}, {"ledger", ledger_to}, {"sale", sale_to}, {"return", return_to},
                     {"customers_hash", hash}};
    tx.commit();
    return out;
}

// Applies one phone action. Business rule failures are recorded as rejections.
void perform(Context& ctx, const std::string& action_id, const std::string& type, const json& p,
             std::int64_t& customer_id) {
    Database& db = ctx.db;
    if (type == "new_customer") {
        const std::string en = trim(str(p, "name_en")), ur = trim(str(p, "name_ur"));
        if (en.empty() && ur.empty()) throw AppError("required", "name");
        if (en.size() > 200 || ur.size() > 400 || str(p, "phone").size() > 40 || str(p, "address").size() > 400)
            throw AppError("invalid_input", "name");
        customer_id = db.insert("INSERT INTO customers (name_en,name_ur,phone,address) VALUES (?,?,?,?)",
                                {en, ur, str(p, "phone"), str(p, "address")});
    } else if (type == "payment") {
        const std::string ref = str(p, "customer_action");
        if (!ref.empty()) {  // customer was created on the phone and had no PC number yet
            const json made = db.scalar("SELECT customer_id FROM sync_applied WHERE action_id=? AND status='applied'", {ref});
            if (!made.is_number()) throw AppError("not_found", "customer");
            customer_id = made.get<std::int64_t>();
        } else {
            customer_id = id_of(p, "customer_id");
        }
        const auto amount = money(p, "amount");
        if (amount <= 0) throw AppError("invalid_amount");
        if (db.one("SELECT id FROM customers WHERE id=? AND active=1", {customer_id}).is_null())
            throw AppError("not_found", "customer");
        if (amount > customer_balance(db, customer_id)) throw AppError("payment_exceeds_balance");
        std::string note = str(p, "note");
        if (note.size() > 400) throw AppError("invalid_input", "note");
        note = note.empty() ? "Mobile" : "Mobile: " + note;
        db.exec("INSERT INTO customer_ledger (customer_id,type,amount,note) VALUES (?,'payment',?,?)",
                {customer_id, -amount, note});
    } else {
        throw AppError("invalid_input", "type");
    }
    db.exec("INSERT INTO activity_logs (username, action, detail) VALUES ('mobile', ?, ?)",
            {type == "payment" ? "khata_payment" : "customer_saved",
             "customer " + std::to_string(customer_id) + " [" + action_id + "]"});
}

}  // namespace

void register_sync(App& app) {
    app.route("sync.export", "internal", [](Context& ctx, const json&) -> json { return export_changes(ctx); });

    // Called after an upload succeeded.
    app.route("sync.commit", "internal", [](Context& ctx, const json& p) -> json {
        Transaction tx(ctx.db);
        if (str(p, "db_id") != database_id(ctx.db)) return json::object();  // data was replaced meanwhile
        set_state(ctx.db, "ledger", std::to_string(integer(p, "ledger")));
        set_state(ctx.db, "sale", std::to_string(integer(p, "sale")));
        set_state(ctx.db, "return", std::to_string(integer(p, "return")));
        set_state(ctx.db, "customers_hash", str(p, "customers_hash"));
        set_state(ctx.db, "initialised", "1");
        tx.commit();
        return json::object();
    });

    // Forces everything to be uploaded again (used when connecting to a cloud project).
    app.route("sync.reset", "internal", [](Context& ctx, const json&) -> json {
        ctx.db.exec("DELETE FROM sync_state WHERE key<>'db_id'");
        return json::object();
    });

    app.route("sync.apply", "internal", [](Context& ctx, const json& p) -> json {
        const std::string action_id = required(p, "id");
        const std::string type = required(p, "type");
        const json payload = p.value("payload", json::object());
        if (!payload.is_object()) throw AppError("invalid_input", "payload");

        Transaction tx(ctx.db);
        const json done = ctx.db.one("SELECT status, error FROM sync_applied WHERE action_id=?", {action_id});
        if (!done.is_null()) return done;  // already handled: never apply twice

        std::string status = "applied", error;
        std::int64_t customer_id = 0;
        try {
            if (str(p, "db_id") != database_id(ctx.db)) throw AppError("data_changed");
            perform(ctx, action_id, type, payload, customer_id);
        } catch (const AppError& e) {
            if (e.code() == "database") throw;  // temporary problem: try again later
            status = "rejected";
            error = e.code();
        }
        ctx.db.exec("INSERT INTO sync_applied (action_id,status,error,customer_id) VALUES (?,?,?,?)",
                    {action_id, status, error, customer_id ? json(customer_id) : json(nullptr)});
        tx.commit();
        return {{"status", status}, {"error", error}};
    });
}

}  // namespace pos
