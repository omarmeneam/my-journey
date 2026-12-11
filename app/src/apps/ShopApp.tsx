import { useCallback, useEffect, useState } from "react";
import { api, errText, type ShopState } from "../api";

const SLOTS: Record<string, string> = { accent: "Neon trim", rug: "Rug", wrist: "Wrist", hand: "Hand", desk: "Desk" };

export function ShopApp({ onChanged }: { onChanged(): void }) {
  const [shop, setShop] = useState<ShopState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => { api.shopState().then(setShop).catch((e) => setErr(errText(e))); }, []);
  useEffect(() => { load(); }, [load]);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<ShopState>) => {
    if (busy) return;
    setBusy(true); setErr(null);
    try { setShop(await f()); onChanged(); } catch (e) { setErr(errText(e)); load(); } finally { setBusy(false); }
  };
  if (!shop) return <div className="app-pad muted">{err ?? "Loading…"}</div>;
  return (
    <div className="app-pad shop-app" data-testid="shop">
      <h2>Shop</h2>
      <p className="muted small">Coins come from real milestones (one coin for every 5 book XP) and buy only looks: no payments, no random rewards, no effect on XP, ranks or skills. Buying is final; you can take an item off and put it back any time.</p>
      {!shop.purchasesOpen && <p className="note" role="note" data-testid="shop-paused">Purchases are paused: studio customization is coming in a later update, so nothing you buy now could be shown in your room. Your coins and everything you own are kept, and owned items can still be worn.</p>}
      <p className="stat"><b data-testid="shop-balance">{shop.balance}</b><span>coins</span></p>
      {err && <p className="error" role="alert" data-testid="shop-error">{err}</p>}
      {Object.entries(SLOTS).map(([slot, title]) => (
        <section key={slot}>
          <h3>{title}</h3>
          <ul className="col">
            {shop.items.filter((i) => i.slot === slot).map((i) => (
              <li key={i.id} className="row" data-testid={`item-${i.id}`}>
                <b>{i.name}</b> <span className="muted small">{i.desc}</span>
                {!i.owned && <button className="btn small" onClick={() => run(() => api.shopBuy(i.id))} disabled={busy || !shop.purchasesOpen || shop.balance < i.price} title={shop.purchasesOpen ? undefined : "Paused until studio customization arrives"} data-testid={`buy-${i.id}`}>Buy for {i.price}</button>}
                {i.owned && !i.equipped && <button className="btn small" onClick={() => run(() => api.shopEquip(slot, i.id))} disabled={busy} data-testid={`wear-${i.id}`}>Wear</button>}
                {i.owned && i.equipped && <button className="btn small ghost" onClick={() => run(() => api.shopEquip(slot, null))} disabled={busy} data-testid={`remove-${i.id}`}>Take off</button>}
                {i.equipped && <span className="badge verified">worn</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
