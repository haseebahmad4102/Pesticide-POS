// Customers (with Khata) and suppliers.
#include "../app.hpp"

namespace pos {
namespace {

void require_name(const json& p) {
    if (trim(str(p, "name_en")).empty() && trim(str(p, "name_ur")).empty()) throw AppError("required", "name");
}

}  // namespace

void register_parties(App& app) {
    app.route("customers.list", "customers", [](Context& ctx, const json& p) -> json {
        const std::string raw = trim(str(p, "search"));
        const std::string q = like(raw);
        return ctx.db.query(
            "SELECT c.*, COALESCE((SELECT SUM(amount) FROM customer_ledger l WHERE l.customer_id=c.id),0) AS balance "
            "FROM customers c WHERE c.active=1 AND (?='' OR c.name_en LIKE ? ESCAPE '\\' OR c.name_ur LIKE ? ESCAPE '\\' "
            "OR c.phone LIKE ? ESCAPE '\\') ORDER BY c.name_en, c.name_ur LIMIT 1000",
            {raw, q, q, q});
    });

    app.route("customers.save", "customers", [](Context& ctx, const json& p) -> json {
        require_name(p);
        auto id = integer(p, "id");
        Transaction tx(ctx.db);
        // Only managers and admins may raise how much credit a customer gets.
        std::int64_t limit = money(p, "credit_limit");
        const bool may_set_limit = ctx.user.role == "admin" || ctx.user.role == "manager";
        if (!may_set_limit)
            limit = id ? ctx.db.scalar("SELECT COALESCE((SELECT credit_limit FROM customers WHERE id=?),0)", {id})
                             .get<std::int64_t>()
                       : 0;
        std::vector<json> v = {str(p, "name_en"), str(p, "name_ur"), str(p, "phone"),
                               str(p, "cnic"),    str(p, "address"), limit};
        if (id == 0) {
            id = ctx.db.insert(
                "INSERT INTO customers (name_en,name_ur,phone,cnic,address,credit_limit) VALUES (?,?,?,?,?,?)", v);
            const auto opening = money(p, "opening_balance");
            if (opening > 0) {
                if (!may_set_limit) throw AppError("forbidden");
                ctx.db.exec(
                    "INSERT INTO customer_ledger (customer_id,type,amount,note,user_id) VALUES (?,'opening',?,'',?)",
                    {id, opening, ctx.user.id});
            }
        } else {
            v.push_back(id);
            if (ctx.db.exec("UPDATE customers SET name_en=?,name_ur=?,phone=?,cnic=?,address=?,credit_limit=? WHERE id=?",
                            v) == 0)
                throw AppError("not_found", "customer");
        }
        ctx.log("customer_saved", str(p, "name_en") + " " + str(p, "name_ur"));
        tx.commit();
        return {{"id", id}};
    });

    app.route("customers.delete", "customers", [](Context& ctx, const json& p) -> json {
        const auto id = id_of(p);
        Transaction tx(ctx.db);
        if (customer_balance(ctx.db, id) != 0) throw AppError("balance_not_zero");
        if (ctx.db.scalar("SELECT COUNT(*) FROM leases WHERE customer_id=? AND status='ongoing'", {id}).get<int>() > 0)
            throw AppError("has_open_lease");
        ctx.db.exec("UPDATE customers SET active=0 WHERE id=?", {id});
        ctx.log("customer_deleted", std::to_string(id));
        tx.commit();
        return json::object();
    });

    app.route("customers.ledger", "customers", [](Context& ctx, const json& p) -> json {
        const auto id = id_of(p);
        return {{"entries", ctx.db.query(
                                "SELECT l.*, s.invoice_no, r.credit_note_no, ls.lease_no FROM customer_ledger l "
                                "LEFT JOIN sales s ON l.type='sale' AND s.id=l.ref_id "
                                "LEFT JOIN sale_returns r ON l.type='return' AND r.id=l.ref_id "
                                "LEFT JOIN leases ls ON l.type='lease' AND ls.id=l.ref_id "
                                "WHERE l.customer_id=? ORDER BY l.id",
                                {id})},
                {"balance", customer_balance(ctx.db, id)}};
    });

    app.route("customers.receivePayment", "customers", [](Context& ctx, const json& p) -> json {
        const auto id = id_of(p, "customer_id");
        const auto amount = money(p, "amount");
        if (amount <= 0) throw AppError("invalid_amount");
        Transaction tx(ctx.db);
        if (ctx.db.one("SELECT id FROM customers WHERE id=?", {id}).is_null()) throw AppError("not_found", "customer");
        if (amount > customer_balance(ctx.db, id)) throw AppError("payment_exceeds_balance");
        ctx.db.exec("INSERT INTO customer_ledger (customer_id,type,amount,note,user_id) VALUES (?,'payment',?,?,?)",
                    {id, -amount, str(p, "note"), ctx.user.id});
        ctx.log("khata_payment", "customer " + std::to_string(id) + ": " + std::to_string(amount));
        tx.commit();
        return {{"balance", customer_balance(ctx.db, id)}};
    });

    app.route("suppliers.list", "suppliers", [](Context& ctx, const json& p) -> json {
        const std::string raw = trim(str(p, "search"));
        const std::string q = like(raw);
        return ctx.db.query(
            "SELECT s.*, COALESCE((SELECT SUM(amount) FROM supplier_ledger l WHERE l.supplier_id=s.id),0) AS balance "
            "FROM suppliers s WHERE s.active=1 AND (?='' OR s.name_en LIKE ? ESCAPE '\\' OR s.name_ur LIKE ? ESCAPE '\\' "
            "OR s.phone LIKE ? ESCAPE '\\') ORDER BY s.name_en, s.name_ur",
            {raw, q, q, q});
    });

    app.route("suppliers.save", "suppliers", [](Context& ctx, const json& p) -> json {
        require_name(p);
        auto id = integer(p, "id");
        Transaction tx(ctx.db);
        std::vector<json> v = {str(p, "name_en"), str(p, "name_ur"), str(p, "phone"), str(p, "address"), str(p, "ntn")};
        if (id == 0) {
            id = ctx.db.insert("INSERT INTO suppliers (name_en,name_ur,phone,address,ntn) VALUES (?,?,?,?,?)", v);
            const auto opening = money(p, "opening_balance");
            if (opening > 0)
                ctx.db.exec("INSERT INTO supplier_ledger (supplier_id,type,amount,user_id) VALUES (?,'opening',?,?)",
                            {id, opening, ctx.user.id});
        } else {
            v.push_back(id);
            if (ctx.db.exec("UPDATE suppliers SET name_en=?,name_ur=?,phone=?,address=?,ntn=? WHERE id=?", v) == 0)
                throw AppError("not_found", "supplier");
        }
        ctx.log("supplier_saved", str(p, "name_en") + " " + str(p, "name_ur"));
        tx.commit();
        return {{"id", id}};
    });

    app.route("suppliers.delete", "suppliers", [](Context& ctx, const json& p) -> json {
        const auto id = id_of(p);
        Transaction tx(ctx.db);
        if (supplier_balance(ctx.db, id) != 0) throw AppError("balance_not_zero");
        ctx.db.exec("UPDATE suppliers SET active=0 WHERE id=?", {id});
        ctx.log("supplier_deleted", std::to_string(id));
        tx.commit();
        return json::object();
    });

    app.route("suppliers.ledger", "suppliers", [](Context& ctx, const json& p) -> json {
        const auto id = id_of(p);
        return {{"entries", ctx.db.query(
                                "SELECT l.*, pu.purchase_no FROM supplier_ledger l LEFT JOIN purchases pu "
                                "ON l.type='purchase' AND pu.id=l.ref_id WHERE l.supplier_id=? ORDER BY l.id",
                                {id})},
                {"balance", supplier_balance(ctx.db, id)}};
    });

    app.route("suppliers.pay", "suppliers", [](Context& ctx, const json& p) -> json {
        const auto id = id_of(p, "supplier_id");
        const auto amount = money(p, "amount");
        if (amount <= 0) throw AppError("invalid_amount");
        Transaction tx(ctx.db);
        if (amount > supplier_balance(ctx.db, id)) throw AppError("payment_exceeds_balance");
        ctx.db.exec("INSERT INTO supplier_ledger (supplier_id,type,amount,note,user_id) VALUES (?,'payment',?,?,?)",
                    {id, -amount, str(p, "note"), ctx.user.id});
        ctx.log("supplier_payment", "supplier " + std::to_string(id) + ": " + std::to_string(amount));
        tx.commit();
        return {{"balance", supplier_balance(ctx.db, id)}};
    });
}

}  // namespace pos
