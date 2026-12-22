// Leasing of spray machines, tanks and containers.
#include <algorithm>

#include "../app.hpp"

namespace pos {
namespace {

const std::string kLeaseSelect =
    "SELECT l.*, a.code AS asset_code, a.name_en AS asset_en, a.name_ur AS asset_ur, c.name_en AS customer_en, "
    "c.name_ur AS customer_ur, c.phone AS customer_phone, c.cnic AS customer_cnic, c.address AS customer_address, "
    "(l.status='ongoing' AND l.due_date < date('now','localtime')) AS overdue "
    "FROM leases l JOIN lease_assets a ON a.id=l.asset_id JOIN customers c ON c.id=l.customer_id ";

std::int64_t days_between(Database& db, const std::string& from, const std::string& to) {
    return db.scalar("SELECT CAST(julianday(?) - julianday(?) AS INTEGER)", {to, from}).get<std::int64_t>();
}

// Rent is per calendar day (minimum one day); late fee applies to each day after the due date.
json settlement(Context& ctx, const json& p) {
    const auto id = id_of(p);
    const json lease = ctx.db.one("SELECT * FROM leases WHERE id=?", {id});
    if (lease.is_null()) throw AppError("not_found", "lease");
    if (lease["status"].get<std::string>() != "ongoing") throw AppError("lease_already_returned");
    std::string returned = date_of(p, "returned_date");
    if (returned.empty()) returned = today(ctx.db);
    const std::string start = lease["start_date"].get<std::string>();
    if (returned < start) throw AppError("invalid_date", "returned_date");

    const std::int64_t qty = lease["quantity"].get<std::int64_t>();
    const std::int64_t days = std::max<std::int64_t>(1, days_between(ctx.db, start, returned));
    const std::int64_t late = std::max<std::int64_t>(0, days_between(ctx.db, lease["due_date"].get<std::string>(), returned));
    const std::int64_t rent = days * lease["daily_rate"].get<std::int64_t>() * qty;
    const std::int64_t late_fee = late * lease["late_fee_per_day"].get<std::int64_t>() * qty;
    const std::int64_t damage = money(p, "damage_charge");
    const std::int64_t charges = rent + late_fee + damage;
    const std::int64_t deposit = lease["deposit"].get<std::int64_t>();
    return {{"returned_date", returned},
            {"days_charged", days},
            {"late_days", late},
            {"rent", rent},
            {"late_fee", late_fee},
            {"damage_charge", damage},
            {"total_charges", charges},
            {"deposit", deposit},
            {"deposit_refunded", std::max<std::int64_t>(0, deposit - charges)},
            {"amount_due", std::max<std::int64_t>(0, charges - deposit)}};
}

}  // namespace

void register_leases(App& app) {
    app.route("assets.list", "leases", [](Context& ctx, const json&) -> json {
        return ctx.db.query(
            "SELECT a.*, a.total_qty - COALESCE((SELECT SUM(quantity) FROM leases l WHERE l.asset_id=a.id "
            "AND l.status='ongoing'),0) AS available FROM lease_assets a WHERE a.active=1 ORDER BY a.code");
    });

    app.route("assets.save", "leases", [](Context& ctx, const json& p) -> json {
        // Rates and deposits are set by managers and admins.
        if (ctx.user.role != "admin" && ctx.user.role != "manager") throw AppError("forbidden");
        const std::string code = required(p, "code");
        const std::string name = required(p, "name_en");
        const std::string type = str(p, "type", "sprayer");
        if (type != "sprayer" && type != "tank" && type != "container" && type != "other")
            throw AppError("invalid_input", "type");
        const auto qty = integer(p, "total_qty", 1);
        if (qty < 0) throw AppError("invalid_quantity");
        auto id = integer(p, "id");
        Transaction tx(ctx.db);
        if (id && qty < ctx.db.scalar("SELECT COALESCE(SUM(quantity),0) FROM leases WHERE asset_id=? AND status='ongoing'",
                                      {id})
                            .get<std::int64_t>())
            throw AppError("asset_in_use");
        std::vector<json> v = {code, name, str(p, "name_ur"), type, qty, money(p, "daily_rate"),
                               money(p, "security_deposit"), money(p, "late_fee_per_day")};
        if (id == 0) {
            id = ctx.db.insert(
                "INSERT INTO lease_assets (code,name_en,name_ur,type,total_qty,daily_rate,security_deposit,late_fee_per_day) "
                "VALUES (?,?,?,?,?,?,?,?)",
                v);
        } else {
            v.push_back(id);
            ctx.db.exec(
                "UPDATE lease_assets SET code=?,name_en=?,name_ur=?,type=?,total_qty=?,daily_rate=?,security_deposit=?,"
                "late_fee_per_day=? WHERE id=?",
                v);
        }
        ctx.log("asset_saved", code);
        tx.commit();
        return {{"id", id}};
    });

    app.route("leases.list", "leases", [](Context& ctx, const json& p) -> json {
        const std::string status = str(p, "status", "all");  // all | ongoing | overdue | returned
        const std::string raw = trim(str(p, "search"));
        const std::string q = like(raw);
        return ctx.db.query(
            kLeaseSelect +
                "WHERE (?='all' OR (?='ongoing' AND l.status='ongoing') OR (?='returned' AND l.status='returned') "
                "OR (?='overdue' AND l.status='ongoing' AND l.due_date < date('now','localtime'))) "
                "AND (?='' OR l.lease_no LIKE ? ESCAPE '\\' OR c.name_en LIKE ? ESCAPE '\\' OR c.name_ur LIKE ? ESCAPE '\\' "
                "OR c.phone LIKE ? ESCAPE '\\') ORDER BY l.id DESC LIMIT 500",
            {status, status, status, status, raw, q, q, q, q});
    });

    app.route("leases.get", "leases", [](Context& ctx, const json& p) -> json {
        const json row = ctx.db.one(kLeaseSelect + "WHERE l.id=?", {id_of(p)});
        if (row.is_null()) throw AppError("not_found", "lease");
        return row;
    });

    app.route("leases.create", "leases", [](Context& ctx, const json& p) -> json {
        const auto asset_id = id_of(p, "asset_id");
        const auto customer = id_of(p, "customer_id");
        const auto qty = integer(p, "quantity", 1);
        if (qty <= 0) throw AppError("invalid_quantity");
        std::string start = date_of(p, "start_date");
        const std::string due = date_of(p, "due_date");
        if (due.empty()) throw AppError("required", "due_date");

        Transaction tx(ctx.db);
        if (start.empty()) start = today(ctx.db);
        if (due < start) throw AppError("invalid_date", "due_date");
        const json asset = ctx.db.one("SELECT * FROM lease_assets WHERE id=? AND active=1", {asset_id});
        if (asset.is_null()) throw AppError("not_found", "asset");
        if (ctx.db.one("SELECT id FROM customers WHERE id=? AND active=1", {customer}).is_null())
            throw AppError("not_found", "customer");
        const std::int64_t out =
            ctx.db.scalar("SELECT COALESCE(SUM(quantity),0) FROM leases WHERE asset_id=? AND status='ongoing'", {asset_id})
                .get<std::int64_t>();
        if (qty > asset["total_qty"].get<std::int64_t>() - out)
            throw AppError("asset_unavailable", asset["name_en"].get<std::string>());

        const std::string number = next_number(ctx.db, "lease", "LS");
        const auto id = ctx.db.insert(
            "INSERT INTO leases (lease_no,asset_id,customer_id,quantity,start_date,due_date,daily_rate,late_fee_per_day,"
            "deposit,note,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            {number, asset_id, customer, qty, start, due, asset["daily_rate"], asset["late_fee_per_day"],
             money(p, "deposit", asset["security_deposit"].get<std::int64_t>() * qty), str(p, "note"), ctx.user.id});
        ctx.log("lease_created", number);
        tx.commit();
        return {{"id", id}, {"lease_no", number}};
    });

    app.route("leases.quoteReturn", "leases", [](Context& ctx, const json& p) -> json { return settlement(ctx, p); });

    app.route("leases.return", "leases", [](Context& ctx, const json& p) -> json {
        Transaction tx(ctx.db);
        json s = settlement(ctx, p);
        const auto id = id_of(p);
        const json lease = ctx.db.one("SELECT lease_no, customer_id FROM leases WHERE id=?", {id});
        const std::int64_t due = s["amount_due"].get<std::int64_t>();
        const std::int64_t collected = money(p, "amount_collected", due);
        if (collected > due) throw AppError("paid_exceeds_total");
        const std::int64_t to_khata = due - collected;
        if (to_khata > 0)
            ctx.db.exec("INSERT INTO customer_ledger (customer_id,type,amount,ref_id,user_id) VALUES (?,'lease',?,?,?)",
                        {lease["customer_id"], to_khata, id, ctx.user.id});
        ctx.db.exec(
            "UPDATE leases SET status='returned', returned_date=?, days_charged=?, late_days=?, rent=?, late_fee=?, "
            "damage_charge=?, amount_collected=?, amount_to_khata=?, deposit_refunded=?, condition_note=? WHERE id=?",
            {s["returned_date"], s["days_charged"], s["late_days"], s["rent"], s["late_fee"], s["damage_charge"],
             collected, to_khata, s["deposit_refunded"], str(p, "condition_note"), id});
        ctx.log("lease_returned", lease["lease_no"].get<std::string>());
        tx.commit();
        return {{"id", id}};
    });
}

}  // namespace pos
