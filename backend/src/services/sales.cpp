// Billing: totals, tax, FEFO batch allocation, payments, Khata and draft bills.
// `sales.quote` runs the exact same code as `sales.create` and rolls back, so the
// totals shown on screen can never differ from the saved invoice.
#include <algorithm>
#include <cstdlib>

#include "../app.hpp"

namespace pos {
namespace {

struct Line {
    std::int64_t product_id, batch_id, unit_price, unit_cost;
    double quantity, tax_rate;
    std::int64_t gross, discount, taxable = 0, tax = 0, total = 0;
    std::string name_en, name_ur, batch_no, expiry;
};

// Splits `amount` across `weights` proportionally; parts always add up to `amount`.
std::vector<std::int64_t> apportion(std::int64_t amount, const std::vector<std::int64_t>& weights) {
    std::vector<std::int64_t> out(weights.size(), 0);
    std::int64_t weight_left = 0;
    for (const auto w : weights) weight_left += w;
    for (size_t i = 0; i < weights.size() && weight_left > 0; ++i) {
        out[i] = std::llround(static_cast<double>(amount) * static_cast<double>(weights[i]) /
                              static_cast<double>(weight_left));
        out[i] = std::min(out[i], amount);
        amount -= out[i];
        weight_left -= weights[i];
    }
    return out;
}

// Allocates one cart row to batches (earliest expiry first) and takes the stock.
void add_item(Context& ctx, const json& item, std::int64_t sale_id, std::vector<Line>& lines) {
    const auto product = id_of(item, "product_id");
    const double qty = round3(num(item, "quantity"));
    if (!(qty > 0)) throw AppError("invalid_quantity");
    const json p = ctx.db.one("SELECT * FROM products WHERE id=? AND active=1", {product});
    if (p.is_null()) throw AppError("not_found", "product");
    const std::string name = p["name_en"].get<std::string>();

    const std::int64_t list_price = p["selling_price"].get<std::int64_t>();
    std::int64_t price = money(item, "unit_price", list_price);
    if (price != list_price && !role_has(ctx.user.role, "sales.discount")) price = list_price;

    const std::int64_t gross = std::llround(qty * static_cast<double>(price));
    const std::int64_t discount = money(item, "discount");
    if (discount > gross) throw AppError("discount_too_large", name);

    const auto chosen = integer(item, "batch_id");
    const json batches = ctx.db.query(
        "SELECT id, batch_no, expiry_date, quantity, purchase_price, "
        "(expiry_date<>'' AND expiry_date < date('now','localtime')) AS expired FROM batches "
        "WHERE product_id=? AND quantity>0 AND (?=0 OR id=?) ORDER BY (expiry_date=''), expiry_date, id",
        {product, chosen, chosen});

    double remaining = qty;
    std::vector<Line> parts;
    for (const json& b : batches) {
        if (remaining <= 0) break;
        if (b["expired"].get<int>() != 0) {
            if (chosen) throw AppError("expired_batch", name);
            continue;
        }
        const double take = std::min(remaining, b["quantity"].get<double>());
        Line line{};
        line.product_id = product;
        line.batch_id = b["id"].get<std::int64_t>();
        line.unit_price = price;
        line.unit_cost = b["purchase_price"].get<std::int64_t>();
        line.quantity = round3(take);
        line.tax_rate = p["tax_rate"].get<double>();
        line.name_en = name;
        line.name_ur = p["name_ur"].get<std::string>();
        line.batch_no = b["batch_no"].get<std::string>();
        line.expiry = b["expiry_date"].get<std::string>();
        parts.push_back(line);
        move_stock(ctx, line.batch_id, -line.quantity, "sale", sale_id);
        remaining = round3(remaining - take);
    }
    if (remaining > 0) throw AppError("insufficient_stock", name);

    std::vector<std::int64_t> weights;
    for (const Line& l : parts) weights.push_back(std::llround(l.quantity * 1000.0));
    const auto gross_parts = apportion(gross, weights);
    const auto discount_parts = apportion(discount, gross_parts);
    for (size_t i = 0; i < parts.size(); ++i) {
        parts[i].gross = gross_parts[i];
        parts[i].discount = discount_parts[i];
        lines.push_back(parts[i]);
    }
}

// Must be called inside a transaction.
json build_sale(Context& ctx, const json& p, bool preview) {
    const json items = p.value("items", json::array());
    if (!items.is_array() || items.empty()) throw AppError("empty_cart");
    if (items.size() > 500) throw AppError("invalid_input", "items");

    const bool inclusive = setting(ctx.db, "tax_inclusive") == "1";
    const auto customer_id = integer(p, "customer_id");
    std::string customer_name = trim(str(p, "customer_name"));
    json customer = nullptr;
    if (customer_id) {
        customer = ctx.db.one("SELECT * FROM customers WHERE id=? AND active=1", {customer_id});
        if (customer.is_null()) throw AppError("not_found", "customer");
        customer_name = customer["name_en"].get<std::string>();
        if (customer_name.empty()) customer_name = customer["name_ur"].get<std::string>();
    }
    const std::string mode = str(p, "payment_mode", "cash");
    if (mode != "cash" && mode != "upi" && mode != "card" && mode != "credit")
        throw AppError("invalid_input", "payment_mode");

    const std::string number = next_number(ctx.db, "invoice", "INV");
    const auto sale_id = ctx.db.insert(
        "INSERT INTO sales (invoice_no,customer_id,customer_name,payment_mode,payment_ref,gross,discount,taxable,"
        "tax_total,total,paid,tax_inclusive,note,user_id) VALUES (?,?,?,?,?,0,0,0,0,0,0,?,?,?)",
        {number, customer_id ? json(customer_id) : json(nullptr), customer_name, mode, str(p, "payment_ref"),
         inclusive, str(p, "note"), ctx.user.id});

    std::vector<Line> lines;
    for (const json& item : items) add_item(ctx, item, sale_id, lines);

    std::int64_t gross = 0, line_discount = 0;
    std::vector<std::int64_t> after;
    for (const Line& l : lines) {
        gross += l.gross;
        line_discount += l.discount;
        after.push_back(l.gross - l.discount);
    }
    const auto bill_discount = money(p, "bill_discount");
    if (bill_discount > gross - line_discount) throw AppError("discount_too_large");

    if (!role_has(ctx.user.role, "sales.discount")) {
        const double max_pct = std::atof(setting(ctx.db, "cashier_max_discount_percent", "0").c_str());
        if (static_cast<double>(line_discount + bill_discount) > static_cast<double>(gross) * max_pct / 100.0 + 0.5)
            throw AppError("discount_limit");
    }

    const auto shares = apportion(bill_discount, after);
    std::int64_t taxable = 0, tax_total = 0, total = 0;
    json out_items = json::array();
    for (size_t i = 0; i < lines.size(); ++i) {
        Line& l = lines[i];
        l.discount += shares[i];
        const std::int64_t net = l.gross - l.discount;
        if (inclusive) {
            l.total = net;
            l.tax = std::llround(static_cast<double>(net) * l.tax_rate / (100.0 + l.tax_rate));
            l.taxable = net - l.tax;
        } else {
            l.taxable = net;
            l.tax = std::llround(static_cast<double>(net) * l.tax_rate / 100.0);
            l.total = net + l.tax;
        }
        taxable += l.taxable;
        tax_total += l.tax;
        total += l.total;
        ctx.db.exec(
            "INSERT INTO sale_items (sale_id,product_id,batch_id,quantity,unit_price,unit_cost,discount,tax_rate,"
            "taxable,tax,total) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            {sale_id, l.product_id, l.batch_id, l.quantity, l.unit_price, l.unit_cost, l.discount, l.tax_rate,
             l.taxable, l.tax, l.total});
        out_items.push_back({{"product_id", l.product_id}, {"name_en", l.name_en}, {"name_ur", l.name_ur},
                             {"batch_no", l.batch_no}, {"expiry_date", l.expiry}, {"quantity", l.quantity},
                             {"unit_price", l.unit_price}, {"discount", l.discount}, {"tax_rate", l.tax_rate},
                             {"tax", l.tax}, {"total", l.total}});
    }

    std::int64_t paid = total, tendered = 0;
    if (!preview) {
        if (mode == "cash") {
            tendered = money(p, "tendered", total);
            if (tendered < total) throw AppError("tendered_too_low");
        } else if (mode == "credit") {
            if (!customer_id) throw AppError("customer_required");
            paid = money(p, "paid", 0);
            if (paid > total) throw AppError("paid_exceeds_total");
            const std::int64_t owed = total - paid;
            const std::int64_t limit = customer["credit_limit"].get<std::int64_t>();
            if (limit > 0 && customer_balance(ctx.db, customer_id) + owed > limit)
                throw AppError("credit_limit", customer_name);
            if (owed > 0)
                ctx.db.exec(
                    "INSERT INTO customer_ledger (customer_id,type,amount,ref_id,user_id) VALUES (?,'sale',?,?,?)",
                    {customer_id, owed, sale_id, ctx.user.id});
        }
    }
    ctx.db.exec("UPDATE sales SET gross=?,discount=?,taxable=?,tax_total=?,total=?,paid=?,tendered=? WHERE id=?",
                {gross, line_discount + bill_discount, taxable, tax_total, total, paid, tendered, sale_id});

    return {{"id", sale_id},           {"invoice_no", number},
            {"gross", gross},          {"discount", line_discount + bill_discount},
            {"taxable", taxable},      {"tax_total", tax_total},
            {"total", total},          {"tax_inclusive", inclusive},
            {"items", out_items}};
}

}  // namespace

void register_sales(App& app) {
    app.route("sales.quote", "sales", [](Context& ctx, const json& p) -> json {
        Transaction tx(ctx.db);  // never committed
        return build_sale(ctx, p, true);
    });

    app.route("sales.create", "sales", [](Context& ctx, const json& p) -> json {
        Transaction tx(ctx.db);
        const json result = build_sale(ctx, p, false);
        const auto draft = integer(p, "draft_id");
        if (draft) ctx.db.exec("DELETE FROM drafts WHERE id=?", {draft});
        ctx.log("sale_created", result["invoice_no"].get<std::string>() + " total " +
                                    std::to_string(result["total"].get<std::int64_t>()));
        tx.commit();
        return {{"id", result["id"]}, {"invoice_no", result["invoice_no"]}};
    });

    app.route("sales.list", "sales", [](Context& ctx, const json& p) -> json {
        const std::string raw = trim(str(p, "search"));
        const std::string q = like(raw);
        const std::string from = date_of(p, "from"), to = date_of(p, "to");
        return ctx.db.query(
            "SELECT s.*, u.username, (SELECT COALESCE(SUM(total),0) FROM sale_returns r WHERE r.sale_id=s.id) AS returned "
            "FROM sales s LEFT JOIN users u ON u.id=s.user_id "
            "WHERE (?='' OR s.invoice_no LIKE ? ESCAPE '\\' OR s.customer_name LIKE ? ESCAPE '\\') "
            "AND (?='' OR date(s.created_at)>=?) AND (?='' OR date(s.created_at)<=?) ORDER BY s.id DESC LIMIT 500",
            {raw, q, q, from, from, to, to});
    });

    // Full invoice for viewing, printing and returns. Look up by id or invoice number.
    app.route("sales.get", "sales", [](Context& ctx, const json& p) -> json {
        const auto id = integer(p, "id");
        const std::string number = trim(str(p, "invoice_no"));
        json sale = ctx.db.one(
            "SELECT s.*, u.username, c.name_en AS customer_en, c.name_ur AS customer_ur, c.phone AS customer_phone "
            "FROM sales s LEFT JOIN users u ON u.id=s.user_id LEFT JOIN customers c ON c.id=s.customer_id "
            "WHERE s.id=? OR s.invoice_no=? COLLATE NOCASE",
            {id, number});
        if (sale.is_null()) throw AppError("invoice_not_found", number);
        sale["items"] = ctx.db.query(
            "SELECT i.id, i.product_id, i.quantity, i.unit_price, i.discount, i.tax_rate, i.taxable, i.tax, i.total, "
            "p.name_en, p.name_ur, p.unit, b.batch_no, b.expiry_date, "
            "COALESCE((SELECT SUM(quantity) FROM sale_return_items r WHERE r.sale_item_id=i.id),0) AS returned_qty "
            "FROM sale_items i JOIN products p ON p.id=i.product_id JOIN batches b ON b.id=i.batch_id "
            "WHERE i.sale_id=? ORDER BY i.id",
            {sale["id"]});
        sale["customer_balance"] =
            sale["customer_id"].is_null() ? json(nullptr)
                                          : json(customer_balance(ctx.db, sale["customer_id"].get<std::int64_t>()));
        return sale;
    });

    app.route("drafts.save", "sales", [](Context& ctx, const json& p) -> json {
        const json payload = p.value("payload", json(nullptr));
        if (!payload.is_object()) throw AppError("invalid_input", "payload");
        const std::string text = payload.dump();
        if (text.size() > 500000) throw AppError("invalid_input", "payload");
        auto id = integer(p, "id");
        if (id && ctx.db.exec("UPDATE drafts SET label=?, payload=? WHERE id=?", {str(p, "label"), text, id}) > 0)
            return {{"id", id}};
        id = ctx.db.insert("INSERT INTO drafts (label,payload,user_id) VALUES (?,?,?)",
                           {str(p, "label"), text, ctx.user.id});
        return {{"id", id}};
    });

    app.route("drafts.list", "sales", [](Context& ctx, const json&) -> json {
        json rows = ctx.db.query("SELECT * FROM drafts ORDER BY id DESC");
        for (auto& r : rows) r["payload"] = json::parse(r["payload"].get<std::string>(), nullptr, false);
        return rows;
    });

    app.route("drafts.delete", "sales", [](Context& ctx, const json& p) -> json {
        ctx.db.exec("DELETE FROM drafts WHERE id=?", {id_of(p)});
        return json::object();
    });
}

}  // namespace pos
