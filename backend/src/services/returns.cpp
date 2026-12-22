// Sales returns: full or partial, linked to the invoice, with stock restoration and credit note.
#include <algorithm>
#include <set>

#include "../app.hpp"

namespace pos {

void register_returns(App& app) {
    app.route("returns.create", "returns", [](Context& ctx, const json& p) -> json {
        const auto sale_id = id_of(p, "sale_id");
        const json items = p.value("items", json::array());
        if (!items.is_array() || items.empty()) throw AppError("empty_return");
        // auto : reduce any outstanding Khata first, refund the rest in cash
        // cash : only for invoices that were paid in full
        // khata: keep the whole amount as customer credit
        const std::string method = str(p, "refund_method", "auto");
        if (method != "auto" && method != "cash" && method != "khata")
            throw AppError("invalid_input", "refund_method");

        Transaction tx(ctx.db);
        const json sale = ctx.db.one("SELECT * FROM sales WHERE id=?", {sale_id});
        if (sale.is_null()) throw AppError("invoice_not_found");
        const std::string number = next_number(ctx.db, "credit_note", "CN");
        const auto return_id = ctx.db.insert(
            "INSERT INTO sale_returns (credit_note_no,sale_id,taxable,tax_total,total,reason,user_id) "
            "VALUES (?,?,0,0,0,?,?)",
            {number, sale_id, str(p, "reason"), ctx.user.id});

        std::int64_t tax_total = 0, total = 0;
        std::set<std::int64_t> seen;
        for (const json& item : items) {
            const auto item_id = id_of(item, "sale_item_id");
            const double qty = round3(num(item, "quantity"));
            const bool restock = flag(item, "restock", true);
            if (!(qty > 0)) throw AppError("invalid_quantity");
            if (!seen.insert(item_id).second) throw AppError("invalid_input", "items");
            const json line = ctx.db.one("SELECT * FROM sale_items WHERE id=? AND sale_id=?", {item_id, sale_id});
            if (line.is_null()) throw AppError("not_found", "sale item");
            const json done = ctx.db.one(
                "SELECT COALESCE(SUM(quantity),0) AS qty, COALESCE(SUM(tax),0) AS tax, COALESCE(SUM(total),0) AS total "
                "FROM sale_return_items WHERE sale_item_id=?",
                {item_id});
            const double sold = line["quantity"].get<double>();
            const double left = round3(sold - done["qty"].get<double>());
            if (qty > left) throw AppError("return_exceeds_sold");

            std::int64_t line_total, line_tax;
            if (qty == left) {  // last return of this line takes the remainder, so no paisa is lost
                line_total = line["total"].get<std::int64_t>() - done["total"].get<std::int64_t>();
                line_tax = line["tax"].get<std::int64_t>() - done["tax"].get<std::int64_t>();
            } else {
                line_total = std::llround(line["total"].get<double>() * qty / sold);
                line_tax = std::llround(line["tax"].get<double>() * qty / sold);
            }
            ctx.db.exec(
                "INSERT INTO sale_return_items (return_id,sale_item_id,quantity,taxable,tax,total,restocked) "
                "VALUES (?,?,?,?,?,?,?)",
                {return_id, item_id, qty, line_total - line_tax, line_tax, line_total, restock});
            if (restock) move_stock(ctx, line["batch_id"].get<std::int64_t>(), qty, "return", return_id);
            tax_total += line_tax;
            total += line_total;
        }

        std::int64_t khata = 0;
        const std::int64_t customer =
            sale["customer_id"].is_null() ? 0 : sale["customer_id"].get<std::int64_t>();
        if (method == "khata") {
            if (!customer) throw AppError("customer_required");
            khata = total;
        } else if (method == "cash") {
            if (sale["paid"].get<std::int64_t>() < sale["total"].get<std::int64_t>())
                throw AppError("cash_refund_not_allowed");
        } else if (customer) {
            khata = std::min(total, std::max<std::int64_t>(0, customer_balance(ctx.db, customer)));
        }
        if (khata > 0)
            ctx.db.exec("INSERT INTO customer_ledger (customer_id,type,amount,ref_id,user_id) VALUES (?,'return',?,?,?)",
                        {customer, -khata, return_id, ctx.user.id});
        ctx.db.exec("UPDATE sale_returns SET taxable=?,tax_total=?,total=?,khata_adjusted=?,cash_refunded=? WHERE id=?",
                    {total - tax_total, tax_total, total, khata, total - khata, return_id});
        ctx.log("return_created", number + " for " + sale["invoice_no"].get<std::string>());
        tx.commit();
        return {{"id", return_id}, {"credit_note_no", number}};
    });

    app.route("returns.list", "returns", [](Context& ctx, const json&) -> json {
        return ctx.db.query(
            "SELECT r.*, s.invoice_no, s.customer_name FROM sale_returns r JOIN sales s ON s.id=r.sale_id "
            "ORDER BY r.id DESC LIMIT 500");
    });

    app.route("returns.get", "returns", [](Context& ctx, const json& p) -> json {
        const auto id = id_of(p);
        json note = ctx.db.one(
            "SELECT r.*, s.invoice_no, s.customer_name, c.name_ur AS customer_ur, u.username FROM sale_returns r "
            "JOIN sales s ON s.id=r.sale_id LEFT JOIN customers c ON c.id=s.customer_id "
            "LEFT JOIN users u ON u.id=r.user_id WHERE r.id=?",
            {id});
        if (note.is_null()) throw AppError("not_found", "credit note");
        note["items"] = ctx.db.query(
            "SELECT ri.quantity, ri.taxable, ri.tax, ri.total, ri.restocked, si.unit_price, p.name_en, p.name_ur, "
            "b.batch_no FROM sale_return_items ri JOIN sale_items si ON si.id=ri.sale_item_id "
            "JOIN products p ON p.id=si.product_id JOIN batches b ON b.id=si.batch_id WHERE ri.return_id=?",
            {id});
        return note;
    });
}

}  // namespace pos
