"use client";

import { useEffect, useMemo, useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
const USER_ID = 1;
const USER_EMAIL = "test@example.com";

export default function Home() {
  const [income, setIncome] = useState(2000);
  const [categories, setCategories] = useState([]);
  const [status, setStatus] = useState("inactive");
  const [error, setError] = useState("");

  async function loadData() {
    setError("");

    const userResponse = await fetch(`${API_URL}/users/${USER_ID}/subscription`);
    if (!userResponse.ok) {
      setError("Impossible de vérifier l'abonnement.");
      return;
    }

    const user = await userResponse.json();
    setStatus(user.subscription_status);

    if (user.subscription_status !== "active") {
      setCategories([]);
      return;
    }

    const categoryResponse = await fetch(`${API_URL}/categories?income=${income}`, {
      headers: { "x-user-id": String(USER_ID) }
    });

    if (!categoryResponse.ok) {
      setError("Impossible de charger les catégories.");
      return;
    }

    setCategories(await categoryResponse.json());
  }

  useEffect(() => {
    loadData();
  }, [income]);

  async function subscribe() {
    setError("");

    const response = await fetch(`${API_URL}/billing/create-checkout-session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: USER_ID, email: USER_EMAIL })
    });

    if (!response.ok) {
      setError("Impossible de démarrer le paiement Stripe.");
      return;
    }

    const { url } = await response.json();
    if (url) {
      window.location.href = url;
    }
  }

  const totals = useMemo(() => {
    const budget = categories.reduce((sum, row) => sum + (row.budget ?? 0), 0);
    const spent = categories.reduce((sum, row) => sum + (row.spent ?? 0), 0);
    return { budget, spent, remaining: Math.max(0, budget - spent) };
  }, [categories]);

  return (
    <main style={{ padding: 16, fontFamily: "system-ui" }}>
      <h1>ThinkBudget</h1>
      <p>Statut abonnement : <b>{status}</b></p>
      <button onClick={subscribe}>S'abonner 2,50€/mois</button>

      {status !== "active" && (
        <p style={{ marginTop: 10 }}>
          Votre abonnement doit être actif pour accéder au tableur budgétaire.
        </p>
      )}

      {error && <p style={{ color: "crimson" }}>{error}</p>}

      {status === "active" && (
        <>
          <div style={{ marginTop: 12 }}>
            <label>Revenu mensuel (€) </label>
            <input
              type="number"
              value={income}
              onChange={(event) => setIncome(Number(event.target.value))}
            />
          </div>

          <p>
            Budget: {totals.budget.toFixed(2)}€ · Dépensé: {totals.spent.toFixed(2)}€ · Reste: {totals.remaining.toFixed(2)}€
          </p>

          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                {["Catégorie", "Budget", "Dépensé", "Reste", "% revenu"].map((header) => (
                  <th
                    key={header}
                    style={{ textAlign: "left", borderBottom: "1px solid #ddd", padding: 8 }}
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {categories.map((row) => (
                <tr key={row.id}>
                  <td style={{ padding: 8 }}>{row.name}</td>
                  <td style={{ padding: 8 }}>{(row.budget ?? 0).toFixed(2)}€</td>
                  <td style={{ padding: 8 }}>{(row.spent ?? 0).toFixed(2)}€</td>
                  <td style={{ padding: 8 }}>{(row.remaining ?? 0).toFixed(2)}€</td>
                  <td style={{ padding: 8 }}>
                    {row.pct_of_income == null ? "—" : `${row.pct_of_income.toFixed(1)}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </main>
  );
}
