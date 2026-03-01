import express from "express";
import cors from "cors";
import Database from "better-sqlite3";
import Stripe from "stripe";
import "dotenv/config";

const app = express();
const db = new Database("finance.sqlite");
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? "", {
  apiVersion: "2024-06-20"
});

app.use(cors());

// Stripe webhook MUST receive raw body before express.json() middleware.
app.post("/billing/webhook", express.raw({ type: "application/json" }), (req, res) => {
  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    return res.status(400).send(`Webhook Error: ${error.message}`);
  }

  if (
    event.type === "customer.subscription.created" ||
    event.type === "customer.subscription.updated"
  ) {
    const sub = event.data.object;
    const mappedStatus =
      sub.status === "active"
        ? "active"
        : sub.status === "past_due"
          ? "past_due"
          : sub.status === "canceled"
            ? "canceled"
            : "inactive";

    db.prepare(
      `
      UPDATE users
      SET subscription_status = ?, stripe_subscription_id = ?
      WHERE stripe_customer_id = ?
    `
    ).run(mappedStatus, sub.id, sub.customer);
  }

  if (event.type === "customer.subscription.deleted") {
    const sub = event.data.object;

    db.prepare(
      `
      UPDATE users
      SET subscription_status = 'canceled'
      WHERE stripe_customer_id = ?
    `
    ).run(sub.customer);
  }

  return res.json({ received: true });
});

app.use(express.json());

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  stripe_customer_id TEXT,
  subscription_status TEXT NOT NULL DEFAULT 'inactive',
  stripe_subscription_id TEXT
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  bucket TEXT NOT NULL,
  budget_mode TEXT NOT NULL,
  budget_value REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  label TEXT NOT NULL,
  amount REAL NOT NULL,
  category_id INTEGER,
  FOREIGN KEY(category_id) REFERENCES categories(id)
);
`);

const categoryCount = db.prepare("SELECT COUNT(*) AS c FROM categories").get().c;
if (categoryCount === 0) {
  const insert = db.prepare(
    "INSERT INTO categories (name,bucket,budget_mode,budget_value) VALUES (?,?,?,?)"
  );
  insert.run("Loyer", "FACTURES", "EUR", 700);
  insert.run("Courses", "FACTURES", "EUR", 250);
  insert.run("Sorties", "LOISIRS", "EUR", 120);
  insert.run("Invest ETF", "INVESTISSEMENTS", "PERCENT", 10);
}

const userCount = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
if (userCount === 0) {
  db.prepare("INSERT INTO users (email) VALUES (?)").run("test@example.com");
}

function requireActiveSub(req, res, next) {
  const userId = Number(req.header("x-user-id"));
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);

  if (!user || user.subscription_status !== "active") {
    return res.status(402).json({ error: "Subscription required" });
  }

  next();
}

function computeSpentByCategory() {
  const rows = db
    .prepare(
      `
    SELECT category_id, SUM(amount) AS spent
    FROM transactions
    WHERE amount < 0 AND category_id IS NOT NULL
    GROUP BY category_id
  `
    )
    .all();

  const spentMap = new Map();
  for (const row of rows) {
    spentMap.set(row.category_id, Math.abs(row.spent ?? 0));
  }

  return spentMap;
}

app.post("/billing/create-checkout-session", async (req, res) => {
  const { userId, email } = req.body;

  let user = db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  if (!user) {
    const info = db.prepare("INSERT INTO users (email) VALUES (?)").run(email);
    user = db.prepare("SELECT * FROM users WHERE id = ?").get(info.lastInsertRowid);
  }

  let customerId = user.stripe_customer_id;
  if (!customerId) {
    const customer = await stripe.customers.create({ email: user.email });
    customerId = customer.id;

    db.prepare("UPDATE users SET stripe_customer_id = ? WHERE id = ?").run(
      customerId,
      user.id
    );
  }

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    line_items: [{ price: process.env.PRICE_ID, quantity: 1 }],
    success_url: `${process.env.FRONT_URL}/success`,
    cancel_url: `${process.env.FRONT_URL}/billing`
  });

  return res.json({ url: session.url });
});

app.get("/categories", requireActiveSub, (req, res) => {
  const income = Number(req.query.income ?? 0);
  const categories = db.prepare("SELECT * FROM categories ORDER BY id").all();
  const spentMap = computeSpentByCategory();

  const enriched = categories.map((category) => {
    const spent = spentMap.get(category.id) ?? 0;
    const budget =
      category.budget_mode === "EUR"
        ? category.budget_value
        : income * (category.budget_value / 100);
    const remaining = Math.max(0, budget - spent);
    const pctOfIncome = income > 0 ? (budget / income) * 100 : null;

    return {
      ...category,
      spent,
      budget,
      remaining,
      pct_of_income: pctOfIncome
    };
  });

  return res.json(enriched);
});

app.get("/transactions", requireActiveSub, (req, res) => {
  const rows = db
    .prepare(
      `
      SELECT t.*, c.name AS category_name
      FROM transactions t
      LEFT JOIN categories c ON c.id = t.category_id
      ORDER BY date DESC, id DESC
    `
    )
    .all();

  return res.json(rows);
});

app.get("/users/:id/subscription", (req, res) => {
  const id = Number(req.params.id);
  const user = db
    .prepare("SELECT id, email, subscription_status FROM users WHERE id = ?")
    .get(id);

  if (!user) {
    return res.status(404).json({ error: "User not found" });
  }

  return res.json(user);
});

const port = Number(process.env.PORT ?? 3001);
app.listen(port, () => {
  console.log(`API on http://localhost:${port}`);
});
