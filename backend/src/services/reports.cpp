// Dashboard and reports. All date ranges are inclusive local dates.
#include "../app.hpp"

namespace pos {
namespace {

struct Range {
    std::string from, to;
};

Range range_of(Database& db, const json& p) {
    Range r{date_of(p, "from"), date_of(p, "to")};
    if (r.to.empty()) r.to = today(db);
    if (r.from.empty()) r.from = r.to.substr(0, 8) + "01";
    return r;
}

}  // namespace

void register_reports(App& app) {
    app.route("dashboard.get", "dashboard", [](Context& ctx, const json&) -> json {
        Database& db = ctx.db;
        const bool money_view = role_has(ctx.user.role, "reports") || role_has(ctx.user.role, "sales");
        json out = json::object();
        if (money_view) {
            out["today"] = db.one(
                "SELECT COUNT(*) AS invoices, COALESCE(SUM(total),0) AS sales, "
                "(SELECT COALESCE(SUM(total),0) FROM sale_returns WHERE date(created_at)=date('now','localtime')) AS returns "
                "FROM sales WHERE date(created_at)=date('now','localtime')");
            out["khata_outstanding"] = db.scalar(
                "SELECT COALESCE(SUM(b),0) FROM (SELECT SUM(amount) AS b FROM customer_ledger GROUP BY customer_id HAVING b>0)");
            out["last_days"] = db.query(
                "WITH RECURSIVE d(day) AS (SELECT date('now','localtime','-13 days') UNION ALL "
                "SELECT date(day,'+1 day') FROM d WHERE day < date('now','localtime')) "
                "SELECT d.day, COALESCE(SUM(s.total),0) AS total FROM d LEFT JOIN sales s ON date(s.created_at)=d.day "
                "GROUP BY d.day ORDER BY d.day");
            out["top_products"] = db.query(
                "SELECT p.name_en, p.name_ur, SUM(i.quantity) AS quantity, SUM(i.total) AS total FROM sale_items i "
                "JOIN sales s ON s.id=i.sale_id JOIN products p ON p.id=i.product_id "
                "WHERE date(s.created_at) >= date('now','localtime','-30 days') GROUP BY p.id ORDER BY total DESC LIMIT 5");
        }
        out["products"] = db.scalar("SELECT COUNT(*) FROM products WHERE active=1");
        out["leases_ongoing"] = db.scalar("SELECT COUNT(*) FROM leases WHERE status='ongoing'");
        return out;
    });

    app.route("reports.sales", "reports", [](Context& ctx, const json& p) -> json {
        const Range r = range_of(ctx.db, p);
        json out;
        out["rows"] = ctx.db.query(
            "SELECT date(created_at) AS date, invoice_no, customer_name, payment_mode, discount, taxable, tax_total, total "
            "FROM sales WHERE date(created_at) BETWEEN ? AND ? ORDER BY id",
            {r.from, r.to});
        out["by_mode"] = ctx.db.query(
            "SELECT payment_mode, COUNT(*) AS invoices, SUM(total) AS total, SUM(paid) AS paid FROM sales "
            "WHERE date(created_at) BETWEEN ? AND ? GROUP BY payment_mode",
            {r.from, r.to});
        out["totals"] = ctx.db.one(
            "SELECT COUNT(*) AS invoices, COALESCE(SUM(total),0) AS sales, COALESCE(SUM(discount),0) AS discount, "
            "COALESCE(SUM(tax_total),0) AS tax, (SELECT COALESCE(SUM(total),0) FROM sale_returns "
            "WHERE date(created_at) BETWEEN ? AND ?) AS returns FROM sales WHERE date(created_at) BETWEEN ? AND ?",
            {r.from, r.to, r.from, r.to});
        return out;
    });

    // Profit = net sales excluding tax minus cost of goods. Returned goods that were not
    // restocked keep their cost (they are a loss).
    app.route("reports.profit", "reports", [](Context& ctx, const json& p) -> json {
        const Range r = range_of(ctx.db, p);
        json out;
        out["rows"] = ctx.db.query(
            "SELECT p.name_en, p.name_ur, ROUND(SUM(x.qty),3) AS quantity, SUM(x.revenue) AS revenue, SUM(x.cost) AS cost, "
            "SUM(x.revenue)-SUM(x.cost) AS profit FROM ("
            " SELECT i.product_id, i.quantity AS qty, i.taxable AS revenue, CAST(ROUND(i.quantity*i.unit_cost) AS INTEGER) AS cost "
            " FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE date(s.created_at) BETWEEN ? AND ? "
            " UNION ALL "
            " SELECT i.product_id, -ri.quantity, -ri.taxable, "
            "  CASE WHEN ri.restocked THEN -CAST(ROUND(ri.quantity*i.unit_cost) AS INTEGER) ELSE 0 END "
            " FROM sale_return_items ri JOIN sale_returns sr ON sr.id=ri.return_id JOIN sale_items i ON i.id=ri.sale_item_id "
            " WHERE date(sr.created_at) BETWEEN ? AND ? "
            ") x JOIN products p ON p.id=x.product_id GROUP BY p.id ORDER BY profit DESC",
            {r.from, r.to, r.from, r.to});
        std::int64_t revenue = 0, cost = 0;
        for (const auto& row : out["rows"]) {
            revenue += row["revenue"].get<std::int64_t>();
            cost += row["cost"].get<std::int64_t>();
        }
        const auto lease = ctx.db.scalar(
            "SELECT COALESCE(SUM(rent+late_fee+damage_charge),0) FROM leases WHERE status='returned' "
            "AND returned_date BETWEEN ? AND ?",
            {r.from, r.to});
        out["totals"] = {{"revenue", revenue}, {"cost", cost}, {"profit", revenue - cost}, {"lease_income", lease}};
        return out;
    });

    app.route("reports.stock", "reports", [](Context& ctx, const json&) -> json {
        json out;
        out["rows"] = ctx.db.query(
            "SELECT p.name_en, p.name_ur, p.brand, b.batch_no, b.expiry_date, b.quantity, "
            "CAST(ROUND(b.quantity*b.purchase_price) AS INTEGER) AS cost_value, "
            "CAST(ROUND(b.quantity*p.selling_price) AS INTEGER) AS retail_value "
            "FROM batches b JOIN products p ON p.id=b.product_id WHERE b.quantity>0 ORDER BY p.name_en, b.expiry_date");
        std::int64_t cost = 0, retail = 0;
        for (const auto& row : out["rows"]) {
            cost += row["cost_value"].get<std::int64_t>();
            retail += row["retail_value"].get<std::int64_t>();
        }
        out["totals"] = {{"cost_value", cost}, {"retail_value", retail}};
        return out;
    });

    app.route("reports.expiry", "reports", [](Context& ctx, const json&) -> json {
        return {{"rows", ctx.db.query(
                             "SELECT p.name_en, p.name_ur, b.batch_no, b.mfg_date, b.expiry_date, b.quantity, "
                             "CAST(julianday(b.expiry_date)-julianday(date('now','localtime')) AS INTEGER) AS days_left, "
                             "CAST(ROUND(b.quantity*b.purchase_price) AS INTEGER) AS cost_value FROM batches b "
                             "JOIN products p ON p.id=b.product_id WHERE b.quantity>0 AND b.expiry_date<>'' "
                             "ORDER BY b.expiry_date")}};
    });

    app.route("reports.gst", "reports", [](Context& ctx, const json& p) -> json {
        const Range r = range_of(ctx.db, p);
        json out;
        out["output"] = ctx.db.query(
            "SELECT tax_rate, SUM(taxable) AS taxable, SUM(tax) AS tax FROM ("
            " SELECT i.tax_rate, i.taxable, i.tax FROM sale_items i JOIN sales s ON s.id=i.sale_id "
            " WHERE date(s.created_at) BETWEEN ? AND ? "
            " UNION ALL "
            " SELECT i.tax_rate, -ri.taxable, -ri.tax FROM sale_return_items ri JOIN sale_returns sr ON sr.id=ri.return_id "
            " JOIN sale_items i ON i.id=ri.sale_item_id WHERE date(sr.created_at) BETWEEN ? AND ? "
            ") GROUP BY tax_rate ORDER BY tax_rate",
            {r.from, r.to, r.from, r.to});
        out["input"] = ctx.db.query(
            "SELECT i.tax_rate, SUM(i.total-i.tax) AS taxable, SUM(i.tax) AS tax FROM purchase_items i "
            "JOIN purchases pu ON pu.id=i.purchase_id WHERE date(pu.created_at) BETWEEN ? AND ? "
            "GROUP BY i.tax_rate ORDER BY i.tax_rate",
            {r.from, r.to});
        std::int64_t output = 0, input = 0;
        for (const auto& row : out["output"]) output += row["tax"].get<std::int64_t>();
        for (const auto& row : out["input"]) input += row["tax"].get<std::int64_t>();
        out["totals"] = {{"output_tax", output}, {"input_tax", input}, {"net_tax", output - input}};
        return out;
    });

    app.route("reports.khata", "reports", [](Context& ctx, const json&) -> json {
        json out;
        out["rows"] = ctx.db.query(
            "SELECT c.name_en, c.name_ur, c.phone, c.credit_limit, SUM(l.amount) AS balance, "
            "MAX(date(l.created_at)) AS last_activity FROM customers c JOIN customer_ledger l ON l.customer_id=c.id "
            "GROUP BY c.id HAVING balance<>0 ORDER BY balance DESC");
        std::int64_t total = 0;
        for (const auto& row : out["rows"]) total += row["balance"].get<std::int64_t>();
        out["totals"] = {{"balance", total}};
        return out;
    });
}

}  // namespace pos
