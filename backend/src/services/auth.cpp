// Login, users, roles and activity logs.
#include "../app.hpp"
#include "../core/crypto.hpp"

namespace pos {
namespace {

constexpr int kIterations = 120000;

void check_password_rules(const std::string& pw) {
    if (pw.size() < 6 || pw.size() > 128) throw AppError("weak_password");
}

std::string check_role(const std::string& role) {
    if (role != "admin" && role != "manager" && role != "cashier" && role != "inventory")
        throw AppError("invalid_input", "role");
    return role;
}

json user_view(const json& row) {
    return {{"id", row["id"]},
            {"username", row["username"]},
            {"full_name", row["full_name"]},
            {"role", row["role"]},
            {"must_change_password", row["must_change_password"].get<int>() != 0},
            {"permissions", permissions_of(row["role"].get<std::string>())}};
}

void set_password(Database& db, std::int64_t id, const std::string& pw, bool must_change) {
    const std::string salt = crypto::random_hex(16);
    db.exec("UPDATE users SET password_hash=?, salt=?, must_change_password=?, failed_attempts=0, locked_until=NULL WHERE id=?",
            {crypto::pbkdf2_hex(pw, salt, kIterations), salt, must_change, id});
}

}  // namespace

void register_auth(App& app) {
    // First run: a default administrator who must change the password at first sign-in.
    Database& db = app.db();
    if (db.scalar("SELECT COUNT(*) FROM users").get<int>() == 0) {
        const auto id = db.insert(
            "INSERT INTO users (username, full_name, role, password_hash, salt) VALUES ('admin','Administrator','admin','','')");
        set_password(db, id, "admin123", true);
    }

    // Reached only through auth.login (see App::dispatch).
    app.route("auth.verify", "public", [](Context& ctx, const json& p) -> json {
        const std::string username = required(p, "username");
        const std::string password = str(p, "password");
        const json row = ctx.db.one(
            "SELECT *, (locked_until IS NOT NULL AND locked_until > datetime('now','localtime')) AS locked "
            "FROM users WHERE username=? AND active=1",
            {username});
        if (row.is_null()) throw AppError("bad_credentials");
        if (row["locked"].get<int>() != 0) throw AppError("account_locked");
        const auto id = row["id"].get<std::int64_t>();
        if (!crypto::equal(crypto::pbkdf2_hex(password, row["salt"].get<std::string>(), kIterations),
                           row["password_hash"].get<std::string>())) {
            // Five wrong attempts lock the account for five minutes.
            ctx.db.exec(
                "UPDATE users SET failed_attempts = failed_attempts + 1, "
                "locked_until = CASE WHEN failed_attempts >= 4 THEN datetime('now','localtime','+5 minutes') ELSE locked_until END "
                "WHERE id=?",
                {id});
            ctx.db.exec("INSERT INTO activity_logs (user_id, username, action) VALUES (?,?,'login_failed')",
                        {id, row["username"]});
            throw AppError("bad_credentials");
        }
        ctx.db.exec("UPDATE users SET failed_attempts=0, locked_until=NULL WHERE id=?", {id});
        ctx.db.exec("INSERT INTO activity_logs (user_id, username, action) VALUES (?,?,'login')", {id, row["username"]});
        return {{"token", crypto::random_hex(32)}, {"user", user_view(row)}};
    });

    app.route("auth.me", "", [](Context& ctx, const json&) -> json {
        return user_view(ctx.db.one("SELECT * FROM users WHERE id=?", {ctx.user.id}));
    });

    app.route("auth.changePassword", "", [](Context& ctx, const json& p) -> json {
        const json row = ctx.db.one("SELECT * FROM users WHERE id=?", {ctx.user.id});
        const std::string next = str(p, "new_password");
        if (!crypto::equal(crypto::pbkdf2_hex(str(p, "old_password"), row["salt"].get<std::string>(), kIterations),
                           row["password_hash"].get<std::string>()))
            throw AppError("wrong_old_password");
        check_password_rules(next);
        if (next == str(p, "old_password")) throw AppError("same_password");
        set_password(ctx.db, ctx.user.id, next, false);
        ctx.log("password_changed");
        return user_view(ctx.db.one("SELECT * FROM users WHERE id=?", {ctx.user.id}));
    });

    app.route("users.list", "users", [](Context& ctx, const json&) -> json {
        return ctx.db.query("SELECT id, username, full_name, role, active, created_at FROM users ORDER BY username");
    });

    app.route("users.save", "users", [](Context& ctx, const json& p) -> json {
        const std::string username = required(p, "username");
        const std::string full_name = str(p, "full_name");
        const std::string role = check_role(required(p, "role"));
        const bool active = flag(p, "active", true);
        const std::string password = str(p, "password");
        auto id = integer(p, "id");
        Transaction tx(ctx.db);
        if (id == 0) {
            check_password_rules(password);
            id = ctx.db.insert(
                "INSERT INTO users (username, full_name, role, active, password_hash, salt) VALUES (?,?,?,?,'','')",
                {username, full_name, role, active});
            set_password(ctx.db, id, password, true);
        } else {
            if (id == ctx.user.id && (!active || role != ctx.user.role)) throw AppError("cannot_modify_self");
            if (ctx.db.exec("UPDATE users SET username=?, full_name=?, role=?, active=? WHERE id=?",
                            {username, full_name, role, active, id}) == 0)
                throw AppError("not_found", "user");
            if (!password.empty()) {
                check_password_rules(password);
                set_password(ctx.db, id, password, id != ctx.user.id);
            }
        }
        if (ctx.db.scalar("SELECT COUNT(*) FROM users WHERE role='admin' AND active=1").get<int>() == 0)
            throw AppError("last_admin");
        ctx.log("user_saved", username + " (" + role + ")");
        tx.commit();
        return {{"id", id}};
    });

    app.route("logs.list", "logs", [](Context& ctx, const json& p) -> json {
        const std::string q = like(str(p, "search"));
        return ctx.db.query(
            "SELECT * FROM activity_logs WHERE username LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\' "
            "OR detail LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 500",
            {q, q, q});
    });
}

}  // namespace pos
