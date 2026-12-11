//! The cosmetic shop. Coins are earned from real milestones (one coin per 5 book XP) and spent here on optional looks only:
//! no payments, no random rewards, nothing that changes XP, ranks, skills or what the app counts as learned. A purchase is one
//! transaction: a negative row in the append-only currency ledger plus the ownership row, so it cannot happen twice or
//! overdraw. Which owned item is worn is a setting per slot.

use rusqlite::{params, Connection};
use serde::Serialize;
use std::collections::BTreeMap;

pub struct Item {
    pub id: &'static str,
    pub slot: &'static str,
    pub name: &'static str,
    pub desc: &'static str,
    pub price: i64,
}

/// The whole catalogue. Slots: accent (neon trim colours), rug, wrist and hand (small avatar details), desk (a small desk item).
pub const CATALOG: &[Item] = &[
    Item { id: "neon-amber", slot: "accent", name: "Amber neon", desc: "Warm amber and orange neon trim along the walls.", price: 30 },
    Item { id: "neon-green", slot: "accent", name: "Green neon", desc: "Terminal green and lime neon trim.", price: 30 },
    Item { id: "neon-violet", slot: "accent", name: "Violet neon", desc: "Violet and blue neon trim.", price: 40 },
    Item { id: "rug-teal", slot: "rug", name: "Teal rug", desc: "A teal rug instead of the red one.", price: 25 },
    Item { id: "rug-forest", slot: "rug", name: "Forest rug", desc: "A deep green rug.", price: 25 },
    Item { id: "bracelet", slot: "wrist", name: "Thin bracelet", desc: "A thin bracelet on the right wrist.", price: 20 },
    Item { id: "ring", slot: "hand", name: "Silver ring", desc: "A small silver ring.", price: 20 },
    Item { id: "desk-duck", slot: "desk", name: "Rubber duck", desc: "A rubber duck for the desk, for talking your bugs through.", price: 15 },
    Item { id: "desk-console", slot: "desk", name: "Retro console", desc: "A small retro console next to the monitors.", price: 40 },
];

pub fn item(id: &str) -> Option<&'static Item> {
    CATALOG.iter().find(|i| i.id == id)
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemState {
    pub id: String,
    pub slot: String,
    pub name: String,
    pub desc: String,
    pub price: i64,
    pub owned: bool,
    pub equipped: bool,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShopState {
    pub balance: i64,
    pub items: Vec<ItemState>,
    /// False while the studio room cannot show purchases (see `buy_gated`); filled in by the command layer.
    pub purchases_open: bool,
}

/// Shown instead of a purchase while the new studio cannot display room and look items.
pub const CLOSED_NOTE: &str = "Studio customization is coming in a later update. Purchases are paused so you do not spend coins on items you cannot see yet; your coins and everything you own are kept.";

fn balance(conn: &Connection) -> Result<i64, String> {
    conn.query_row("SELECT COALESCE(SUM(amount), 0) FROM currency_ledger", [], |r| r.get(0)).map_err(|e| e.to_string())
}

fn owned(conn: &Connection, id: &str) -> Result<bool, String> {
    conn.query_row("SELECT COUNT(*) FROM shop_purchases WHERE item_id = ?1", params![id], |r| r.get::<_, i64>(0)).map(|n| n > 0).map_err(|e| e.to_string())
}

/// What is worn, by slot. Only owned items count (a restored save cannot wear something it does not own).
pub fn equipped(conn: &Connection) -> Result<BTreeMap<String, String>, String> {
    let settings = crate::db::all_settings(conn).map_err(|e| e.to_string())?;
    let mut out = BTreeMap::new();
    for i in CATALOG {
        if settings.get(&format!("cosmetic.{}", i.slot)).is_some_and(|v| v == i.id) && owned(conn, i.id)? {
            out.insert(i.slot.to_string(), i.id.to_string());
        }
    }
    Ok(out)
}

pub fn state(conn: &Connection) -> Result<ShopState, String> {
    let worn = equipped(conn)?;
    let mut items = Vec::new();
    for i in CATALOG {
        items.push(ItemState { id: i.id.into(), slot: i.slot.into(), name: i.name.into(), desc: i.desc.into(), price: i.price, owned: owned(conn, i.id)?, equipped: worn.get(i.slot).is_some_and(|w| w == i.id) });
    }
    Ok(ShopState { balance: balance(conn)?, items, purchases_open: false })
}

/// The purchase boundary used by the `shop_buy` command. `open` is decided by the command layer (closed in every real profile for this
/// release). Nothing else in the app spends coins, so refusing here covers the UI and any direct call. Owned items, the coin balance and
/// wearing items are unaffected.
pub fn buy_gated(conn: &mut Connection, id: &str, open: bool) -> Result<ShopState, String> {
    if !open {
        return Err(CLOSED_NOTE.into());
    }
    buy(conn, id)
}

pub fn buy(conn: &mut Connection, id: &str) -> Result<ShopState, String> {
    let it = item(id).ok_or("that item is not in the shop")?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    if owned(&tx, id)? {
        return Err("you already own that".into());
    }
    let have = balance(&tx)?;
    if have < it.price {
        return Err(format!("it costs {} coins and you have {have}", it.price));
    }
    tx.execute("INSERT INTO currency_ledger (source_key, amount) VALUES (?1, ?2)", params![format!("shop:{id}"), -it.price]).map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO shop_purchases (item_id, price) VALUES (?1, ?2)", params![id, it.price]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    state(conn)
}

/// Wear an owned item, or take the slot's item off with `None`.
pub fn equip(conn: &Connection, slot: &str, id: Option<&str>) -> Result<ShopState, String> {
    if !CATALOG.iter().any(|i| i.slot == slot) {
        return Err("unknown slot".into());
    }
    let key = format!("cosmetic.{slot}");
    match id {
        Some(id) => {
            let it = item(id).filter(|i| i.slot == slot).ok_or("that item does not fit this slot")?;
            if !owned(conn, it.id)? {
                return Err("buy it first".into());
            }
            conn.execute("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![key, id]).map_err(|e| e.to_string())?;
        }
        None => {
            conn.execute("DELETE FROM settings WHERE key = ?1", params![key]).map_err(|e| e.to_string())?;
        }
    }
    state(conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem(coins: i64) -> Connection {
        let mut c = Connection::open_in_memory().unwrap();
        crate::db::migrate(&mut c).unwrap();
        if coins > 0 {
            c.execute("INSERT INTO currency_ledger (source_key, amount) VALUES ('task:x:y', ?1)", params![coins]).unwrap();
        }
        c
    }

    #[test]
    fn buying_spends_coins_once_and_cannot_overdraw() {
        let mut c = mem(50);
        assert!(buy(&mut c, "bracelet").is_ok());
        assert_eq!(state(&c).unwrap().balance, 30);
        assert!(buy(&mut c, "bracelet").is_err(), "twice");
        assert!(buy(&mut c, "neon-violet").unwrap_err().contains("costs 40"), "overdraw");
        assert_eq!(state(&c).unwrap().balance, 30, "a refused purchase changes nothing");
        assert!(buy(&mut c, "nope").is_err());
        assert!(buy(&mut c, "ring").is_ok());
        assert_eq!(state(&c).unwrap().balance, 10);
    }

    #[test]
    fn a_purchase_never_touches_xp_or_progress() {
        let mut c = mem(100);
        let before: i64 = c.query_row("SELECT (SELECT COALESCE(SUM(amount),0) FROM global_xp_ledger) + (SELECT COALESCE(SUM(amount),0) FROM book_xp_ledger) + (SELECT COUNT(*) FROM task_progress)", [], |r| r.get(0)).unwrap();
        buy(&mut c, "rug-teal").unwrap();
        let after: i64 = c.query_row("SELECT (SELECT COALESCE(SUM(amount),0) FROM global_xp_ledger) + (SELECT COALESCE(SUM(amount),0) FROM book_xp_ledger) + (SELECT COUNT(*) FROM task_progress)", [], |r| r.get(0)).unwrap();
        assert_eq!(before, after);
    }

    #[test]
    fn only_owned_items_fitting_the_slot_can_be_worn_and_one_per_slot() {
        let mut c = mem(200);
        assert!(equip(&c, "wrist", Some("bracelet")).unwrap_err().contains("buy it first"));
        buy(&mut c, "bracelet").unwrap();
        buy(&mut c, "neon-amber").unwrap();
        buy(&mut c, "neon-green").unwrap();
        assert!(equip(&c, "hand", Some("bracelet")).is_err(), "wrong slot");
        assert!(equip(&c, "hat", None).is_err(), "unknown slot");
        equip(&c, "wrist", Some("bracelet")).unwrap();
        equip(&c, "accent", Some("neon-amber")).unwrap();
        equip(&c, "accent", Some("neon-green")).unwrap();
        let w = equipped(&c).unwrap();
        assert_eq!((w.get("wrist").map(String::as_str), w.get("accent").map(String::as_str), w.len()), (Some("bracelet"), Some("neon-green"), 2));
        equip(&c, "accent", None).unwrap();
        assert!(!equipped(&c).unwrap().contains_key("accent"));
    }

    #[test]
    fn a_setting_for_an_item_that_is_not_owned_wears_nothing() {
        let c = mem(0);
        c.execute("INSERT INTO settings (key, value) VALUES ('cosmetic.wrist', 'bracelet')", []).unwrap();
        assert!(equipped(&c).unwrap().is_empty());
    }

    #[test]
    fn a_closed_shop_refuses_every_purchase_and_changes_nothing() {
        let mut c = mem(100);
        buy(&mut c, "bracelet").unwrap();
        let before = state(&c).unwrap();
        let err = buy_gated(&mut c, "ring", false).unwrap_err();
        assert!(err.contains("coming in a later update"), "{err}");
        assert!(buy_gated(&mut c, "nope", false).is_err());
        let after = state(&c).unwrap();
        assert_eq!(before, after, "coins and ownership are untouched");
        assert_eq!(after.balance, 80);
        // owned items still can be worn and taken off while purchases are paused
        equip(&c, "wrist", Some("bracelet")).unwrap();
        assert!(equipped(&c).unwrap().contains_key("wrist"));
        // an open shop still works exactly as before
        assert!(buy_gated(&mut c, "ring", true).is_ok());
    }

    #[test]
    fn catalogue_is_consistent() {
        let mut ids: Vec<&str> = CATALOG.iter().map(|i| i.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), CATALOG.len());
        assert!(CATALOG.iter().all(|i| i.price > 0 && ["accent", "rug", "wrist", "hand", "desk"].contains(&i.slot)));
    }
}
