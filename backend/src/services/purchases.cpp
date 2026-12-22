// Purchases from suppliers: creates or tops up batches and updates the supplier ledger.
#include "../app.hpp"

namespace pos {

void register_purchases(App& app) {
    app.route("purchases.create", "purchases", [](Context& ctx, const json& p) -> json {
        const auto supplier = id_of(p, "supplier_id");
        const json items = p.value("items", json::array());
        if (!items.is_array() || items.empty()) throw AppError("empty_cart");

        Transaction tx(ctx.db);
        if (ctx.db.one("SELECT id FROM suppliers WHERE id=? AND active=1", {supplier}).is_null())
            throw AppError("not_found", "supplier");
        const std::string number = next_number(ctx.db, "purchase", "PUR");
        const auto id = ctx.db.insert(
            "INSERT INTO purchases (purchase_no,supplier_id,supplier_invoice,subtotal,tax_total,total,paid,user_id) "
            "VALUES (?,?,?,0,0,0,0,?)",
            {number, supplier, str(p, "supplier_invoice"), ctx.user.id});

        std::int64_t subtotal = 0, tax_total = 0;
        for (const json& item : items) {
            const auto product = id_of(item, "product_id");
            const double qty = round3(num(item, "quantity"));
            const auto cost = money(item, "unit_cost");
            const double rate = num(item, "tax_rate");
            if (!(qty > 0)) throw AppError("invalid_quantity");
            if (rate < 0 || rate > 100) throw AppError("invalid_input", "tax_rate");
            if (ctx.db.one("SELECT id FROM products WHERE id=? AND active=1", {product}).is_null())
                throw AppError("not_found", "product");
            const std::int64_t line = std::llround(qty * static_cast<double>(cost));
            const std::int64_t tax = std::llround(static_cast<double>(line) * rate / 100.0);
            const auto batch = receive_batch(ctx, product, required(item, "batch_no"), date_of(item, "mfg_date"),
                                             date_of(item, "expiry_date"), cost, qty, "purchase", id);
            ctx.db.exec(
                "INSERT INTO purchase_items (purchase_id,product_id,batch_id,quantity,unit_cost,tax_rate,tax,total) "
                "VALUES (?,?,?,?,?,?,?,?)",
                {id, product, batch, qty, cost, rate, tax, line + tax});
            ctx.db.exec("UPDATE products SET purchase_price=? WHERE id=?", {cost, product});
            subtotal += line;
            tax_total += tax;
        }
        const std::int64_t total = subtotal + tax_total;
        const auto paid = money(p, "paid");
        if (paid > total) throw AppError("paid_exceeds_total");
        ctx.db.exec("UPDATE purchases SET subtotal=?, tax_total=?, total=?, paid=? WHERE id=?",
                    {subtotal, tax_total, total, paid, id});
        if (total > paid)
            ctx.db.exec(
                "INSERT INTO supplier_ledger (supplier_id,type,amount,ref_id,user_id) VALUES (?,'purchase',?,?,?)",
                {supplier, total - paid, id, ctx.user.id});
        ctx.log("purchase_created", number);
        tx.commit();
        return {{"id", id}, {"purchase_no", number}, {"total", total}};
    });

    app.route("purchases.list", "purchases", [](Context& ctx, const json&) -> json {
        return ctx.db.query(
            "SELECT p.*, s.name_en AS supplier_en, s.name_ur AS supplier_ur FROM purchases p "
            "JOIN suppliers s ON s.id=p.supplier_id ORDER BY p.id DESC LIMIT 500");
    });

    app.route("purchases.get", "purchases", [](Context& ctx, const json& p) -> json {
        const auto id = id_of(p);
        json purchase = ctx.db.one(
            "SELECT p.*, s.name_en AS supplier_en, s.name_ur AS supplier_ur FROM purchases p "
            "JOIN suppliers s ON s.id=p.supplier_id WHERE p.id=?",
            {id});
        if (purchase.is_null()) throw AppError("not_found", "purchase");
        purchase["items"] = ctx.db.query(
            "SELECT i.*, pr.name_en, pr.name_ur, b.batch_no, b.expiry_date FROM purchase_items i "
            "JOIN products pr ON pr.id=i.product_id JOIN batches b ON b.id=i.batch_id WHERE i.purchase_id=?",
            {id});
        return purchase;
    });
}

}  // namespace pos
