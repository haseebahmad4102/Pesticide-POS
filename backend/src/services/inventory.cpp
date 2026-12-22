// Batch-wise stock, adjustments and low stock / expiry alerts.
#include "../app.hpp"

namespace pos {

void register_inventory(App& app) {
    app.route("inventory.batches", "inventory.view", [](Context& ctx, const json& p) -> json {
        const auto product = integer(p, "product_id");
        const std::string raw = trim(str(p, "search"));
        const std::string q = like(raw);
        const bool empty_too = flag(p, "include_empty");
        return ctx.db.query(
            "SELECT b.id, b.product_id, b.batch_no, b.mfg_date, b.expiry_date, b.quantity, p.name_en, p.name_ur, p.unit, "
            "CAST(julianday(NULLIF(b.expiry_date,'')) - julianday(date('now','localtime')) AS INTEGER) AS days_left "
            "FROM batches b JOIN products p ON p.id=b.product_id "
            "WHERE (?=0 OR b.product_id=?) AND (? OR b.quantity>0) AND (?='' OR p.name_en LIKE ? ESCAPE '\\' "
            "OR p.name_ur LIKE ? ESCAPE '\\' OR b.batch_no LIKE ? ESCAPE '\\') "
            "ORDER BY p.name_en, (b.expiry_date=''), b.expiry_date",
            {product, product, empty_too, raw, q, q, q});
    });

    app.route("inventory.movements", "inventory.view", [](Context& ctx, const json& p) -> json {
        const auto product = integer(p, "product_id");
        return ctx.db.query(
            "SELECT m.*, b.batch_no, p.name_en, p.name_ur, u.username FROM stock_movements m "
            "JOIN batches b ON b.id=m.batch_id JOIN products p ON p.id=m.product_id "
            "LEFT JOIN users u ON u.id=m.user_id WHERE (?=0 OR m.product_id=?) ORDER BY m.id DESC LIMIT 500",
            {product, product});
    });

    app.route("inventory.adjust", "inventory.adjust", [](Context& ctx, const json& p) -> json {
        const auto batch = id_of(p, "batch_id");
        const double delta = round3(num(p, "quantity"));
        if (delta == 0) throw AppError("invalid_quantity");
        const std::string reason = required(p, "reason");
        Transaction tx(ctx.db);
        move_stock(ctx, batch, delta, "adjustment", 0, reason);
        ctx.log("stock_adjusted", "batch " + std::to_string(batch) + ": " + std::to_string(delta) + " - " + reason);
        tx.commit();
        return json::object();
    });

    app.route("alerts.get", "dashboard", [](Context& ctx, const json&) -> json {
        const int days = std::max(1, std::atoi(setting(ctx.db, "expiry_alert_days", "90").c_str()));
        const std::string window = "+" + std::to_string(days) + " days";
        json out;
        out["low_stock"] = ctx.db.query(
            "SELECT p.id, p.name_en, p.name_ur, p.unit, p.reorder_level, "
            "COALESCE(SUM(CASE WHEN b.expiry_date='' OR b.expiry_date >= date('now','localtime') THEN b.quantity ELSE 0 END),0) AS stock "
            "FROM products p LEFT JOIN batches b ON b.product_id=p.id WHERE p.active=1 "
            "GROUP BY p.id HAVING stock <= p.reorder_level ORDER BY stock, p.name_en");
        const std::string batch_sql =
            "SELECT b.id, b.batch_no, b.expiry_date, b.quantity, p.name_en, p.name_ur, p.unit, "
            "CAST(julianday(b.expiry_date) - julianday(date('now','localtime')) AS INTEGER) AS days_left "
            "FROM batches b JOIN products p ON p.id=b.product_id WHERE b.quantity>0 AND b.expiry_date<>'' ";
        out["expired"] = ctx.db.query(batch_sql + "AND b.expiry_date < date('now','localtime') ORDER BY b.expiry_date");
        out["expiring"] = ctx.db.query(
            batch_sql +
                "AND b.expiry_date >= date('now','localtime') AND b.expiry_date <= date('now','localtime',?) "
                "ORDER BY b.expiry_date",
            {window});
        out["overdue_leases"] = ctx.db.query(
            "SELECT l.id, l.lease_no, l.due_date, a.name_en AS asset_en, a.name_ur AS asset_ur, "
            "c.name_en AS customer_en, c.name_ur AS customer_ur, c.phone FROM leases l "
            "JOIN lease_assets a ON a.id=l.asset_id JOIN customers c ON c.id=l.customer_id "
            "WHERE l.status='ongoing' AND l.due_date < date('now','localtime') ORDER BY l.due_date");
        return out;
    });
}

}  // namespace pos
