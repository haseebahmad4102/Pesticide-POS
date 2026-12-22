// Product master data, categories and barcode lookup.
#include <algorithm>

#include "../app.hpp"

namespace pos {
namespace {

// Stock figures: `stock` is everything on hand, `sellable` excludes expired batches.
const std::string kSelect =
    "SELECT p.*, c.name_en AS category_en, c.name_ur AS category_ur, "
    "COALESCE((SELECT SUM(quantity) FROM batches b WHERE b.product_id=p.id),0) AS stock, "
    "COALESCE((SELECT SUM(quantity) FROM batches b WHERE b.product_id=p.id AND "
    "  (b.expiry_date='' OR b.expiry_date >= date('now','localtime'))),0) AS sellable, "
    "(SELECT MIN(expiry_date) FROM batches b WHERE b.product_id=p.id AND b.quantity>0 AND b.expiry_date<>'') AS next_expiry, "
    "(SELECT batch_no FROM batches b WHERE b.product_id=p.id ORDER BY b.id DESC LIMIT 1) AS last_batch "
    "FROM products p LEFT JOIN categories c ON c.id=p.category_id ";

// Cashiers do not see purchase cost.
json hide_cost(const Context& ctx, json rows) {
    if (role_has(ctx.user.role, "products.edit") || role_has(ctx.user.role, "reports")) return rows;
    for (auto& r : rows) r.erase("purchase_price");
    return rows;
}

}  // namespace

void register_products(App& app) {
    app.route("categories.list", "", [](Context& ctx, const json&) -> json {
        return ctx.db.query("SELECT * FROM categories ORDER BY name_en");
    });

    app.route("categories.save", "products.edit", [](Context& ctx, const json& p) -> json {
        const std::string en = required(p, "name_en");
        auto id = integer(p, "id");
        if (id == 0)
            id = ctx.db.insert("INSERT INTO categories (name_en, name_ur) VALUES (?,?)", {en, str(p, "name_ur")});
        else
            ctx.db.exec("UPDATE categories SET name_en=?, name_ur=? WHERE id=?", {en, str(p, "name_ur"), id});
        ctx.log("category_saved", en);
        return {{"id", id}};
    });

    app.route("products.list", "products.view", [](Context& ctx, const json& p) -> json {
        const std::string raw = trim(str(p, "search"));
        const std::string q = like(raw);
        const auto category = integer(p, "category_id");
        const auto limit = std::clamp<std::int64_t>(integer(p, "limit", 1000), 1, 1000);
        return hide_cost(ctx, ctx.db.query(
            kSelect +
                "WHERE p.active=1 AND (?='' OR p.name_en LIKE ? ESCAPE '\\' OR p.name_ur LIKE ? ESCAPE '\\' "
                "OR p.brand LIKE ? ESCAPE '\\' OR p.active_ingredient LIKE ? ESCAPE '\\' OR p.barcode=? "
                "OR EXISTS (SELECT 1 FROM batches b WHERE b.product_id=p.id AND b.batch_no=?)) "
                "AND (?=0 OR p.category_id=?) ORDER BY p.name_en LIMIT ?",
            {raw, q, q, q, q, raw, raw, category, category, limit}));
    });

    app.route("products.byBarcode", "products.view", [](Context& ctx, const json& p) -> json {
        const json rows = hide_cost(
            ctx, ctx.db.query(kSelect + "WHERE p.active=1 AND p.barcode=?", {required(p, "barcode")}));
        if (rows.empty()) throw AppError("barcode_not_found", str(p, "barcode"));
        return rows[0];
    });

    app.route("products.save", "products.edit", [](Context& ctx, const json& p) -> json {
        const std::string name = required(p, "name_en");
        const double tax = num(p, "tax_rate");
        if (tax < 0 || tax > 100) throw AppError("invalid_input", "tax_rate");
        const double reorder = num(p, "reorder_level");
        if (reorder < 0) throw AppError("invalid_input", "reorder_level");
        const std::string image = str(p, "image");
        if (image.size() > 400000 || (!image.empty() && image.rfind("data:image/", 0) != 0))
            throw AppError("invalid_input", "image");
        const std::string code = trim(str(p, "barcode"));
        const auto category = integer(p, "category_id");

        std::vector<json> values = {name,
                                    str(p, "name_ur"),
                                    str(p, "brand"),
                                    category ? json(category) : json(nullptr),
                                    str(p, "active_ingredient"),
                                    str(p, "concentration"),
                                    str(p, "unit", "Bottle"),
                                    code.empty() ? json(nullptr) : json(code),
                                    money(p, "purchase_price"),
                                    money(p, "selling_price"),
                                    tax,
                                    reorder,
                                    image};
        auto id = integer(p, "id");
        Transaction tx(ctx.db);
        if (id == 0) {
            id = ctx.db.insert(
                "INSERT INTO products (name_en,name_ur,brand,category_id,active_ingredient,concentration,unit,"
                "barcode,purchase_price,selling_price,tax_rate,reorder_level,image) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                values);
            // Products created without a barcode get an internal one for label printing.
            if (code.empty()) {
                std::string n = std::to_string(id);
                n.insert(0, n.size() < 8 ? 8 - n.size() : 0, '0');
                ctx.db.exec("UPDATE products SET barcode=? WHERE id=?", {"PP" + n, id});
            }
        } else {
            values.push_back(id);
            if (ctx.db.exec(
                    "UPDATE products SET name_en=?,name_ur=?,brand=?,category_id=?,active_ingredient=?,concentration=?,"
                    "unit=?,barcode=?,purchase_price=?,selling_price=?,tax_rate=?,reorder_level=?,image=? "
                    "WHERE id=? AND active=1",
                    values) == 0)
                throw AppError("not_found", "product");
        }

        // Optional opening batch entered on the product form.
        const std::string batch_no = trim(str(p, "batch_no"));
        const double opening = num(p, "opening_qty");
        if (opening < 0) throw AppError("invalid_quantity");
        if (opening > 0) {
            if (batch_no.empty()) throw AppError("required", "batch_no");
            receive_batch(ctx, id, batch_no, date_of(p, "mfg_date"), date_of(p, "expiry_date"),
                          money(p, "purchase_price"), opening, "opening", 0);
        }
        ctx.log("product_saved", name);
        tx.commit();
        return {{"id", id}};
    });

    // Soft delete keeps invoices and reports intact.
    app.route("products.delete", "products.edit", [](Context& ctx, const json& p) -> json {
        const auto id = id_of(p);
        const json row = ctx.db.one("SELECT name_en FROM products WHERE id=? AND active=1", {id});
        if (row.is_null()) throw AppError("not_found", "product");
        if (ctx.db.scalar("SELECT COALESCE(SUM(quantity),0) FROM batches WHERE product_id=?", {id}).get<double>() > 0)
            throw AppError("product_has_stock");
        ctx.db.exec("UPDATE products SET active=0, barcode=NULL WHERE id=?", {id});
        ctx.log("product_deleted", row["name_en"].get<std::string>());
        return json::object();
    });
}

}  // namespace pos
